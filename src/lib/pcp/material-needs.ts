import type { MaterialControl, MaterialState } from './material-release';
import type { SheetMaterial } from '@/server/persistence/pcp-engineering-contract';

export type PlannedItem = { sheetId: string; sku: string; quantity: number };
export type NeedsQuery =
  | { scope: 'preview'; cut: boolean; items: PlannedItem[] }
  | { scope: 'order' | 'batch'; id: string }
  | { scope: 'open' };

export type Recipe = {
  lossPercent?: number;
  operations?: { operationId: string; name: string; plannedMinutes: number | null; rates: import('./time-cost').HourlyRates | null }[];
  sku: string; code: string; base: number; materials: SheetMaterial[];
};
export type MaterialOrder = {
  id?: string; status?: string; losses?: number; costSteps?: import('./time-cost').TimedStep[]; state?: MaterialState | null;
  sku: string; quantity: number; number?: number; recipe: Recipe | null; legacy?: boolean;
};
export type Requirement = {
  sku: string; name: string; unit: string; needed: number; available: number | null; missing: number | null;
  reserved?: number; consumed?: number; pendingMirror?: number; free?: number; remaining?: number;
  source: string; issue?: string; asOf?: string;
  usage: { label: string; quantity: number }[];
};
export type NeedsReport = {
  controls?: MaterialControl[];
  rows: Requirement[]; incomplete: string[]; orderCount: number; legacy: boolean; warnings: string[];
};

export function orderLabel(order: MaterialOrder) {
  const prefix = order.number ? 'OP ' + String(order.number).padStart(7, '0') + ' · ' : '';
  return prefix + order.sku + (order.recipe ? ' · ficha ' + order.recipe.code : '');
}

// A mesma matéria pode aparecer em várias operações e OPs. Comparamos o saldo uma única vez.
export function totalRequirements(orders: MaterialOrder[]) {
  const totals = new Map<string, { ref: string; row: Requirement }>();
  const incomplete: string[] = [];
  for (const order of orders) {
    const recipe = order.recipe;
    const label = orderLabel(order);
    if (!recipe || recipe.sku !== order.sku || !(recipe.base > 0) || !recipe.materials.length) {
      incomplete.push(label + (recipe?.sku === order.sku ? ' sem insumos cadastrados' : ' sem ficha compatível'));
      continue;
    }
    const quantities = new Map<string, number>();
    for (const m of recipe.materials) {
      const key = JSON.stringify([m.sku, m.unit]);
      if (!totals.has(key)) totals.set(key, { ref: m.ref, row: {
        sku: m.sku, name: m.name, unit: m.unit, needed: 0, available: null, missing: null, source: '—', usage: [],
      } });
      const entry = totals.get(key)!;
      if (entry.ref !== m.ref) entry.row.issue = 'Vínculos diferentes para o mesmo SKU';
      quantities.set(key, (quantities.get(key) ?? 0) + m.quantity);
    }
    for (const [key, amount] of quantities) {
      const { row } = totals.get(key)!;
      const quantity = amount * order.quantity / recipe.base;
      row.needed += quantity;
      row.usage.push({ label, quantity });
    }
  }
  const units = new Map<string, string>();
  for (const { row } of totals.values()) {
    if (!units.has(row.sku)) units.set(row.sku, row.unit);
    if (units.get(row.sku) !== row.unit) units.set(row.sku, '');
  }
  for (const { row } of totals.values()) {
    if (!units.get(row.sku)) row.issue = 'Unidades diferentes para o mesmo SKU';
    row.needed = Number(row.needed.toPrecision(13));
  }
  return { totals: [...totals.values()], incomplete };
}
