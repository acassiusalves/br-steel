import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { componentQuantity, pickSheet, type SheetOption } from '@/lib/pcp/op-generator';

type Row = Record<string, unknown>;

// A mãe de corte agrupa as partes. Só a montagem semanal consome a receita do produto.
// Preserve ordens antigas que já têm reservas ou consumo para conferência e baixa.
export const cutGroupSql = `(o.kind='corte' and o.material_state is null and exists
  (select 1 from brsteel_pcp.production_orders child where child.parent_order_id=o.id))`;

export const SHEETS_SQL = `select s.id, s.code, s.sku, s.name, s.base_quantity,
  (select count(*)::int from brsteel_pcp.product_sheet_steps t where t.sheet_id = s.id) step_count
  from brsteel_pcp.product_sheets s where s.status in ('aberto', 'aberto_avulso')`;

const sheetOption = (r: Row): SheetOption => ({ id: String(r.id), code: String(r.code), sku: String(r.sku), name: String(r.name), stepCount: Number(r.step_count) });

export function groupBySku(rows: Row[]): Map<string, SheetOption[]> {
  const map = new Map<string, SheetOption[]>();
  for (const row of rows) map.set(String(row.sku), [...(map.get(String(row.sku)) ?? []), sheetOption(row)]);
  return map;
}

/** Partes da ficha com quantidade somada por SKU. */
export async function sheetComponents(db: Pool | PoolClient, sheetIds: readonly string[]) {
  const rows = (await db.query(
    `select sheet_id, component_sku, component_name, sum(quantity) as quantity from brsteel_pcp.product_sheet_components
     where sheet_id = any($1) group by sheet_id, component_sku, component_name order by component_sku`, [sheetIds])).rows as Row[];
  const map = new Map<string, { sku: string; name: string | null; quantity: number }[]>();
  for (const r of rows) map.set(String(r.sheet_id), [...(map.get(String(r.sheet_id)) ?? []),
    { sku: String(r.component_sku), name: (r.component_name as string) ?? null, quantity: Number(r.quantity) }]);
  return map;
}

export function cutParts(components: { sku: string; name: string | null; quantity: number }[], options: Map<string, SheetOption[]>,
  quantity: number, base: number) {
  const bySku = new Map<string, { name: string | null; quantity: number }>();
  for (const c of components) bySku.set(c.sku, { name: bySku.get(c.sku)?.name ?? c.name, quantity: (bySku.get(c.sku)?.quantity ?? 0) + c.quantity });
  const parts = [];
  for (const [sku, component] of bySku) {
    const childSheet = pickSheet(options.get(sku) ?? []);
    if (!childSheet) continue;
    parts.push({ sku, description: component.name, sheetId: childSheet.id, quantity: componentQuantity(quantity, component.quantity, base) });
  }
  return parts;
}
