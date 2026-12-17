import 'server-only';
import type { Pool, PoolClient } from 'pg';
import type { MaterialOrder, NeedsQuery, PlannedItem, Recipe } from '@/lib/pcp/material-needs';
import { OperationError } from '@/server/operations/common';
import { executedStepsSql } from './production-time-cost';
import { postgresOnlyRepository } from './source';
import { cutGroupSql, cutParts, groupBySku, sheetComponents, SHEETS_SQL } from './postgres-pcp-parts';

const recipeSql = `jsonb_build_object('sku',s.sku,'code',s.code,'base',s.base_quantity,
  'materials',coalesce(s.extras->'brSteelMaterials','[]'::jsonb))`;

// Na mesma transação das OPs. Uma cópia por ficha no lote, inclusive quando a lista está vazia.
export async function captureRecipes(client: PoolClient, batchId: string) {
  await client.query(`update brsteel_pcp.production_order_batches b
    set params = params || jsonb_build_object('brSteelRecipes',(
      select jsonb_object_agg(s.id::text, ${recipeSql} || jsonb_build_object(
        'lossPercent', s.extras->'brSteelLossPercent',
        'operations', coalesce((select jsonb_agg(jsonb_build_object(
          'operationId', op.id, 'name', op.name, 'plannedMinutes', t.planned_minutes,
          'rates', op.hourly_rates) order by t.position)
          from brsteel_pcp.product_sheet_steps t
          join brsteel_pcp.production_operations op on op.id=t.operation_id
          join brsteel_pcp.production_phases ph on ph.id=op.phase_id
          where t.sheet_id=s.id and not ph.waits), '[]'::jsonb)
      ))
      from brsteel_pcp.product_sheets s where s.id in
        (select sheet_id from brsteel_pcp.production_orders where batch_id=$1)
    )) where b.id=$1`, [batchId]);
}

async function preview(client: PoolClient, items: PlannedItem[], cut: boolean): Promise<MaterialOrder[]> {
  const sheets = (await client.query(SHEETS_SQL)).rows;
  const bySku = groupBySku(sheets);
  const byId = new Map(sheets.map(s => [s.id, s]));
  const components = cut ? await sheetComponents(client, items.map(i => i.sheetId)) : null;
  const expanded = items.flatMap(item => {
    const sheet = byId.get(item.sheetId);
    if (!sheet || sheet.sku !== item.sku || !sheet.step_count)
      throw new OperationError('STALE', 'Revise a ficha e o roteiro de ' + item.sku + '.', 409);
    const parts = cutParts(components?.get(item.sheetId) ?? [], bySku, item.quantity, Number(sheet.base_quantity));
    return parts.length ? parts : [item];
  });
  const recipes = (await client.query(`select s.id, ${recipeSql} recipe from brsteel_pcp.product_sheets s
    where s.id = any($1::uuid[])`, [expanded.map(i => i.sheetId)])).rows;
  const indexed = new Map<string, Recipe>(recipes.map(r => [r.id, r.recipe]));
  return expanded.map(i => ({ sku: i.sku, quantity: i.quantity, recipe: indexed.get(i.sheetId) ?? null }));
}

export const createOrderMaterialsRepository = (pool: Pool) => ({
  async read(input: NeedsQuery): Promise<MaterialOrder[]> {
    if (input.scope === 'preview') {
      const client = await pool.connect();
      try {
        await client.query('begin isolation level repeatable read read only');
        const orders = await preview(client, input.items, input.cut);
        await client.query('commit');
        return orders;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      } finally { client.release(); }
    }
    const filter = input.scope === 'order' ? '(o.id=$1 or o.parent_order_id=$1)' :
      input.scope === 'batch' ? 'o.batch_id=$1' : "o.status in ('a_produzir','produzindo')";
    const rows = (await pool.query(`select o.id, o.status, o.material_state, o.number, o.sku, o.quantity,
        ${input.scope === 'order' ? executedStepsSql : 'null'} as cost_steps,
        (select coalesce(sum(quantity),0) from brsteel_pcp.production_order_losses where order_id=o.id) losses,
        b.params->'brSteelRecipes'->(o.sheet_id::text) frozen,
        case when s.id is not null then ${recipeSql} end current_recipe
      from brsteel_pcp.production_orders o
      left join brsteel_pcp.production_order_batches b on b.id=o.batch_id
      left join brsteel_pcp.product_sheets s on s.id=o.sheet_id
      where ${filter} and not ${cutGroupSql} order by o.number`, input.scope === 'open' ? [] : [input.id])).rows;
    if (!rows.length && input.scope !== 'open') throw new OperationError('NOT_FOUND', 'Ordem ou lote não encontrado.', 404);
    return rows.map(r => ({ id: r.id, status: r.status, state: r.material_state, costSteps: r.cost_steps, losses: Number(r.losses), number: Number(r.number), sku: r.sku, quantity: Number(r.quantity),
      recipe: r.frozen ?? r.current_recipe, legacy: !r.frozen && !!r.current_recipe }));
  },
});

export const orderMaterials = postgresOnlyRepository(createOrderMaterialsRepository);
