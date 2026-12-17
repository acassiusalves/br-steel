import 'server-only';
import { randomUUID } from 'node:crypto';
import { executedStepsSql } from './production-time-cost';
import { orderCost } from '@/lib/pcp/material-cost';
import { applyMovement } from '@/server/operations/finished-ledger';
import { account } from '@/server/integrations/finished-bling';
import { outstanding, type Product } from '@/lib/finished/model';
import type { WriteActor } from './write-audit';
import type { Pool, PoolClient } from 'pg';
import { postgresOnlyRepository } from './source';
import { classifications } from '@/lib/finished/classification';
import { withOperationalWrite } from './postgres-write';
import { recordWriteAudit } from './write-audit';
import { OperationError } from '@/server/operations/common';
import type { State, Production, Movement } from '@/lib/finished/model';

// Mesmo repositório PostgreSQL do PCP. Os pedidos continuam no seletor operacional.
async function production(db: Pool | PoolClient, id?: string) {
  const { rows } = await db.query(
    `select o.id, o.number::int, o.sku, ${id ? `o.material_state, ${executedStepsSql} as cost_steps,
    (select b.params->'brSteelRecipes'->(o.sheet_id::text) from brsteel_pcp.production_order_batches b where b.id=o.batch_id) as recipe,` : ''} coalesce((select sum(quantity) from brsteel_pcp.production_order_losses where order_id=o.id),0)::float8 as losses, o.status <> 'concluido' as open,
 greatest(0,o.quantity-coalesce((select sum(quantity) from brsteel_pcp.production_order_losses where order_id=o.id),0))::float8 as quantity
 from brsteel_pcp.production_orders o where (
   (o.parent_order_id is null and o.kind='semanal') or
   (o.kind='corte' and o.parent_order_id is not null and exists
     (select 1 from brsteel_finished.products p where p.sku=o.sku and p.body->>'semiAccount'=$2)))

 and o.status in ('a_produzir','produzindo','concluido') and ($1::uuid is null or o.id=$1)
 order by o.updated_at desc`,
    [id ?? null, account()],
  );
  return rows.map(({ material_state: materials, cost_steps, recipe, ...op }) => {
    if (materials?.phase === 'settled' || cost_steps)
      op.costing = orderCost(materials?.phase === 'settled' ? materials : null, op.quantity, op.losses, cost_steps, recipe);
    return op as Production;
  });
}
async function load(db: PoolClient | Pool, history = true) {
  const {
    rows: [r],
  } = await db.query(
    `select
 (select json_agg(body order by sku) from brsteel_finished.products) products,
 (select json_agg(body order by body->>'created' desc) from brsteel_finished.lots) lots,
 (select json_agg(body order by seq desc) from brsteel_finished.events
  where $1::boolean or body->>'action' = 'classify') events,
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
// A OP já está travada e concluída nesta transação, inclusive com as perdas da última OS.
// O mesmo bloqueio de escrita é usado pelos recebimentos manuais e pelo quadro.
export const finishedWriteLock = 75121501;

export async function receiveCompletedOrder(db: PoolClient, orderId: string, actor: WriteActor) {
  const [op] = await production(db, orderId);
  if (!op || op.open || !op.quantity) return;
  const document = 'OP ' + String(op.number).padStart(7, '0') + ' · automática';
  const { rows: [row] } = await db.query(
    `select p.body product,
       (select json_agg(l.body) from brsteel_finished.lots l where l.sku=p.sku and l.body->>'op'=$2) lots,
       (select json_agg(e.body) from brsteel_finished.events e where e.body->>'document'=$3) events
     from brsteel_finished.products p where p.sku=$1 and p.body->>'kind'='final'`,
    [op.sku, orderId, document]);
  // OPs antigas ou de itens fora do controle de acabados seguem o fluxo de recebimento manual.
  if (!row) return;
  const product: Product = row.product;
  if (product.semiAccount && product.semiAccount !== account())
    throw new OperationError('STOCK_CONFLICT', 'Confira a conta do semiacabado.', 409);
  const state: State = { products: [product], lots: row.lots ?? [], events: row.events ?? [] };
  const quantity = outstanding(state.lots, op);
  if (!quantity || state.lots.some(l => l.automatic)) return;
  if (!Number.isSafeInteger(quantity))
    throw new OperationError('STOCK_CONFLICT', 'A entrada do produto acabado exige uma quantidade líquida inteira.', 409);
  const request = randomUUID();
  const event = applyMovement(state, { action: 'receive', origin: 'production', sku: op.sku, op: orderId,
    quantity, document }, request, actor.userId, { completedOrder: true, account: account(), op });
  const lot = state.lots[state.lots.length - 1];
  await db.query('insert into brsteel_finished.lots(code,sku,body) values($1,$2,$3)', [lot.code, lot.sku, lot]);
  await db.query('insert into brsteel_finished.events(request,fingerprint,body) values ($1,$2,$3)',
    [request, 'pcp:' + orderId, event]);
  await recordWriteAudit(db, { operation: 'finished.receive', actor: { ...actor, idempotencyKey: request },
    target: { collection: 'finished.events', id: request } });
}

type Change = { request: string; fingerprint: string; version: number; user: string; op?: string };
export function createFinishedRepository(pool: Pool) {
  return {
    async classificationEvents(): Promise<Movement[]> {
      const rows = await pool.query("select body from brsteel_finished.events where body->>'action'='classify' order by seq desc");
      return rows.rows.map((r) => r.body as Movement);
    },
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
        { serializeOn: finishedWriteLock },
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
          const affected = event.sku ?? event.lines[0]?.sku;
          const tag = event.classification;
          const previous = tag?.value === 'supply' ? classifications(state.events, tag.account) : null;
          const guard = tag?.items.filter(i => !previous || previous.byId(i.id)?.value === 'semi').map(i => i.sku) ??
            (affected && ['configure', 'startTransfer', 'transfer', 'count'].includes(event.action) &&
              state.products.some(p => p.sku === affected && p.semiAccount) ? [affected] : []);
          if (guard.length) {
            if (!(await db.query('select pg_try_advisory_xact_lock(16122026) locked')).rows[0].locked)
              throw new OperationError('STALE', 'Aguarde a movimentação de insumos.', 409);
            const held = await db.query(`select 1 from brsteel_pcp.production_orders o,
              jsonb_array_elements(o.material_state->'lines') line
              where o.material_state->>'committed'='true' and line->>'sku'=any($1::text[])
              and ((line->>'reserved')::numeric>0 or (line->>'pendingMirror')::numeric>0
                or o.material_state->'pending'->>'sku'=line->>'sku') limit 1`, [guard]);
            if (held.rowCount) throw new OperationError('STALE','Material com reserva ou consumo pendente em OP.',409);
          }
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
        { serializeOn: finishedWriteLock },
      );
    },
  };
}
export const finished = postgresOnlyRepository(createFinishedRepository);
