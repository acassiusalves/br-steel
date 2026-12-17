import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { OperationError } from '@/server/operations/common';
import type { MaterialEvent, MaterialState } from '@/lib/pcp/material-release';
import { finished, finishedWriteLock } from './finished';
import { classifications } from '@/lib/finished/classification';
import { account } from '@/server/integrations/finished-bling';
import { consumeSemiLots } from './semi-lots';
import { postgresOnlyRepository } from './source';
import { withOperationalWrite } from './postgres-write';
import { recordWriteAudit, type WriteActor } from './write-audit';

export function conflict(message: string): never {
  throw new OperationError('MATERIAL_CONFLICT', message, 409);
}

export function logMaterial(state: MaterialState, event: Omit<MaterialEvent, 'at'>) {
  state.revision = randomUUID();
  state.committed = state.lines.some(l => l.reserved > 0 || l.pendingMirror > 0) || !!state.pending;
  state.events.push({ ...event, at: new Date().toISOString() });
}

async function active(db: Pool | PoolClient): Promise<MaterialState[]> {
  const { rows } = await db.query("select material_state from brsteel_pcp.production_orders where material_state->>'committed'='true'");
  return rows.map(r => r.material_state);
}

const save = async (db: PoolClient, id: string, state: MaterialState) => {
  await db.query('update brsteel_pcp.production_orders set material_state=$2, updated_at=now() where id=$1', [id, JSON.stringify(state)]);
};

export const allocations = postgresOnlyRepository((pool: Pool) => ({
  active: () => active(pool),
  // Serializa a leitura do espelho com as mudanças de origem, saídas locais e outras liberações.
  async exclusive<T>(run: () => Promise<T>) {
    const client = await pool.connect();
    let locked = false, broken = false;
    try {
      locked = (await client.query('select pg_try_advisory_lock(16122026) locked')).rows[0].locked;
      if (!locked) conflict('Outra movimentação de insumos está em curso. Tente novamente.');
      return await run();
    } finally {
      if (locked) await client.query('select pg_advisory_unlock(16122026)').catch(() => { broken = true; });
      client.release(broken);
    }
  },
  async change(id: string, revision: string | null, actor: WriteActor,
    change: (state: MaterialState | null, status: string, number: number) => MaterialState) {
    return withOperationalWrite(pool, async client => {
      const order = (await client.query('select material_state, status, number from brsteel_pcp.production_orders where id=$1 for update', [id])).rows[0];
      if (!order || (order.material_state?.revision ?? null) !== revision)
        conflict('A OP foi atualizada. Confira os valores antes de continuar.');
      const previousCount = order.material_state?.events.length ?? 0;
      const state = change(order.material_state, order.status, Number(order.number));
      for (const event of state.events.slice(previousCount)) {
        const line = state.lines.find(l => l.sku === event.sku);
        if (event.action === 'consume' && line?.deposit != null && !line.supplyId)
          await consumeSemiLots(client, line, event, Number(order.number), actor);
      }
      await save(client, id, state);
      await recordWriteAudit(client, { operation: 'pcp.materials', actor, target: { collection: 'pcp.orders', id } });
      return state;
    }, { serializeOn: finishedWriteLock });
  },
}));

// Validado na mesma transação dos movimentos do quadro, inclusive em grupo e no fechamento automático da mãe.
export async function checkMaterials(db: PoolClient, id: string, action: 'start' | 'finish' | 'cancel', user: string,
  loaded?: { label: string; materials: MaterialState | null; requiresMaterials: boolean }) {
  const state: MaterialState | null = loaded ? loaded.materials :
    (await db.query('select material_state from brsteel_pcp.production_orders where id=$1 for update', [id])).rows[0].material_state;
  if (!state && !loaded?.requiresMaterials) return;
  const label = loaded?.label ?? id;
  if (state?.pending) conflict('Conclua a baixa pendente na OP ' + label + '.');
  if (action === 'cancel') {
    if (state?.phase === 'released') {
      state.phase = 'cancelled';
      state.lines.forEach(l => { l.reserved = 0; });
      logMaterial(state, { action: 'cancel', user });
      await save(db, id, state);
    }
    return;
  }
  if (!state || state.phase === 'returned') conflict('Libere a OP ' + label + ' e reserve os insumos antes de iniciar.');
  if (action === 'finish' && state.phase !== 'settled')
    conflict('Confirme o consumo real em Insumos da OP ' + label + ' antes de concluir.');
}

export async function withSupplyGuard<T>(target: { sku?: string; id?: string; withdrawal?: number }, run: () => Promise<T>) {
  if (!process.env.BRSTEEL_OPERATIONAL_DATABASE_URL) return run();
  return allocations.exclusive(async () => {
    if (target.sku && classifications(await finished.classificationEvents(), account()).semiBySku.has(target.sku))
      conflict('Semiacabado com estoque próprio. Revise a classificação em Produtos.');
    const states = await allocations.active();
    let held = 0;
    for (const state of states) {
      for (const line of state.lines) {
        if (!(line.supplyId && line.supplyId === target.id) && line.sku !== target.sku) continue;
        if (state.pending?.sku === line.sku) conflict('Existe uma baixa em andamento para ' + line.sku + '.');
        if (line.reserved || line.pendingMirror) {
          if (!target.withdrawal) conflict('Há reserva ou consumo pendente para ' + line.sku + '. Confira as OPs.');
          held += line.reserved;
        }
      }
    }
    if (held && target.withdrawal) {
      const { localSupplies } = await import('@/server/operations/engineering-materials');
      const item = (await localSupplies()).find(s => s.id === target.id);
      if (item?.estoqueAtual == null || item.estoqueAtual + 1e-9 < held + target.withdrawal)
        conflict('A saída utilizaria saldo reservado para a produção.');
    }
    return run();
  });
}
