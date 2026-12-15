import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { postgresOnlyRepository } from './source';
import { withOperationalWrite } from './postgres-write';
import { recordWriteAudit } from './write-audit';
import { OperationError } from '@/server/operations/common';
import type { State, Production, Movement } from '@/lib/finished/model';

// Mesmo repositório PostgreSQL do PCP. Os pedidos continuam no seletor operacional.
async function production(db: Pool | PoolClient, id?: string) {
  const { rows } = await db.query(
    `select o.id, o.number::int, o.sku, coalesce((select sum(quantity) from brsteel_pcp.production_order_losses where order_id=o.id),0)::float8 as losses, o.status <> 'concluido' as open,
 greatest(0,o.quantity-coalesce((select sum(quantity) from brsteel_pcp.production_order_losses where order_id=o.id),0))::float8 as quantity
 from brsteel_pcp.production_orders o where o.parent_order_id is null and o.kind='semanal'
 and o.status in ('a_produzir','produzindo','concluido') and ($1::uuid is null or o.id=$1)
 order by o.updated_at desc`,
    [id ?? null],
  );
  return rows as Production[];
}
async function load(db: PoolClient | Pool, history = true) {
  const {
    rows: [r],
  } = await db.query(
    `select
 (select json_agg(body order by sku) from brsteel_finished.products) products,
 (select json_agg(body order by body->>'created' desc) from brsteel_finished.lots) lots,
 case when $1::boolean then (select json_agg(body order by seq desc) from brsteel_finished.events) end events,
 (select coalesce(max(seq),0)::float8 from brsteel_finished.events) version`,
    [history],
  );
  return {
    products: r.products ?? [],
    lots: r.lots ?? [],
    events: r.events ?? [],
    version: Number(r.version),
  } as State & { version: number };
}
type Change = { request: string; fingerprint: string; version: number; user: string; op?: string };
export function createFinishedRepository(pool: Pool) {
  return {
    load: (history = true) => load(pool, history),
    async replay(request: string, fingerprint: string) {
      const {
        rows: [prior],
      } = await pool.query('select fingerprint,body from brsteel_finished.events where request=$1', [request]);
      if (prior && prior.fingerprint !== fingerprint)
        throw new OperationError('REPLAY', 'Tentativa já utilizada.', 409);
      return prior?.body as Movement | undefined;
    },
    async recordResponse(event: Movement) {
      return withOperationalWrite(
        pool,
        async (db) => {
          await db.query('insert into brsteel_finished.events(request,fingerprint,body) values ($1,$2,$3)', [
            event.id,
            'response:' + event.ref,
            event,
          ]);
          await recordWriteAudit(db, {
            operation: 'finished.response',
            actor: { userId: event.actor, source: 'web', clientId: null, idempotencyKey: event.id },
            target: { collection: 'finished.events', id: event.id },
          });
        },
        { serializeOn: 75121501 },
      );
    },
    orders: () => production(pool),
    async sheets() {
      return (
        await pool.query(`select s.sku,s.code,count(t.id)::int steps from brsteel_pcp.product_sheets s
    join brsteel_pcp.product_sheet_steps t on s.id=t.sheet_id where s.status in ('aberto','aberto_avulso') group by s.id`)
      ).rows as { sku: string; code: string; steps: number }[];
    },
    async write(change: Change, run: (state: State, op?: Production) => Promise<Movement>) {
      return withOperationalWrite(
        pool,
        async (db) => {
          const prior = (
            await db.query('select fingerprint,body from brsteel_finished.events where request=$1', [change.request])
          ).rows[0];
          if (prior) {
            if (prior.fingerprint !== change.fingerprint)
              throw new OperationError('REPLAY', 'Tentativa já utilizada.', 409);
            return { event: prior.body as Movement, replayed: true };
          }
          const state = await load(db);
          if (state.version !== change.version)
            throw new OperationError('STALE', 'O estoque mudou. Atualize e confira antes de repetir.', 409);
          const op = change.op ? (await production(db, change.op))[0] : undefined;
          const before = new Map(state.lots.map((l) => [l.code, JSON.stringify(l)]));
          const event = await run(state, op);
          if (event.sku) {
            const p = state.products.find((p) => p.sku === event.sku);
            await db.query(
              'insert into brsteel_finished.products(sku,body) values($1,$2) on conflict(sku) do update set body=excluded.body',
              [event.sku, p],
            );
          }
          for (const l of state.lots) {
            if (before.get(l.code) === JSON.stringify(l)) continue;
            if (before.has(l.code))
              await db.query('update brsteel_finished.lots set body=$2 where code=$1', [l.code, l]);
            else
              await db.query('insert into brsteel_finished.lots(code,sku,body) values($1,$2,$3)', [l.code, l.sku, l]);
          }
          await db.query('insert into brsteel_finished.events(request,fingerprint,body) values ($1,$2,$3)', [
            change.request,
            change.fingerprint,
            event,
          ]);
          await recordWriteAudit(db, {
            operation: 'finished.' + event.action,
            actor: { userId: change.user, source: 'web', clientId: null, idempotencyKey: change.request },
            target: { collection: 'finished.events', id: event.id },
          });
          return { event, replayed: false };
        },
        { serializeOn: 75121501 },
      );
    },
  };
}
export const finished = postgresOnlyRepository(createFinishedRepository);
