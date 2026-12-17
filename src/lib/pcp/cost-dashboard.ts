import { proportionalCents, type MaterialCost } from './material-cost';
import type { TimeCost } from './time-cost';

export type CostOrder = {
  consumedLots?: { lot: string; sku: string; quantity: number; lineCents: number }[];
  number: number; sku: string; name: string; day: string; lots: string[]; settled: boolean; cost: MaterialCost;
};
export type Grouping = 'product' | 'order' | 'day' | 'month';

export function measuredTime(time?: TimeCost) {
  return time?.steps.length && time.steps.every(step => step.activeMs != null) ? time.activeMs : undefined;
}

// Uma baixa identifica o SKU e a unidade, mesmo quando o insumo aparece em várias etapas.
export function consumption(cost: MaterialCost) {
  const usage = new Map<string, { label: string; sku: string; unit: string; expected: number; actual: number }>();
  for (const [list, column] of [[cost.plan?.items ?? [], 'expected'], [cost.items, 'actual']] as const) {
    for (const item of list) {
      const key = JSON.stringify([item.sku, item.unit]);
      const entry = usage.get(key) ?? {
        label: item.name + ' · ' + item.sku, sku: item.sku, unit: item.unit, expected: 0, actual: 0,
      };
      entry[column] += item.quantity;
      usage.set(key, entry);
    }
  }
  return usage;
}

export function comparable({ cost }: CostOrder) {
  return cost.plan?.totalCents != null && cost.totalCents != null && !!cost.time?.complete;
}

// Calcule antes de agrupar. Uma OP pode consumir lotes de outro produto, dia ou mês.
// Um filtro que retire uma das OPs também retira a dedução correspondente.
function internalConsumption(rows: CostOrder[]) {
  const producers = new Map<string, CostOrder>();
  const deductions = new Map<CostOrder, { units: number; cents: number }>();
  for (const row of rows) {
    if (comparable(row) && Number.isSafeInteger(row.cost.good) && row.cost.good > 0)
      for (const lot of row.lots) producers.set(lot, row);
  }
  for (const row of rows) {
    if (!comparable(row) || !row.settled) continue;
    for (const part of row.consumedLots ?? []) {
      const source = producers.get(part.lot);
      if (!source || source === row || source.sku !== part.sku) continue;
      if (!Number.isSafeInteger(part.quantity) || part.quantity <= 0 ||
          !Number.isSafeInteger(part.lineCents) || part.lineCents < 0) continue;
      const used = deductions.get(source) ?? { units: 0, cents: 0 };
      used.units += part.quantity;
      used.cents += part.lineCents;
      deductions.set(source, used);
    }
  }
  return deductions;
}

function summarize(rows: CostOrder[], deductions: ReturnType<typeof internalConsumption>) {
  let planned = 0, actual = 0, count = 0, internalPlanned = 0, internalActual = 0;
  for (const row of rows) {
    if (!comparable(row)) continue;
    const plan = row.cost.plan!.totalCents!;
    const real = row.cost.totalCents!;
    planned += plan;
    actual += real;
    count++;
    const used = deductions.get(row);
    if (used) {
      // O previsto é rateado uma vez pela produção boa. O real já foi rateado
      // em centavos na baixa FIFO, inclusive para lotes com custo fracionado.
      internalPlanned += proportionalCents(plan, Math.min(used.units, row.cost.good), row.cost.good);
      internalActual += Math.min(used.cents, real);
    }
  }
  planned -= internalPlanned;
  actual -= internalActual;
  return { planned, actual, count, internalPlanned, internalActual,
    delta: actual - planned, percent: planned ? (actual - planned) / planned * 100 : null };
}

export function totals(rows: CostOrder[]) {
  return summarize(rows, internalConsumption(rows));
}

export function groupCosts(rows: CostOrder[], mode: Grouping) {
  const deductions = internalConsumption(mode === 'order' ? [] : rows);
  const groups = new Map<string, CostOrder[]>();
  for (const row of rows) {
    const key = mode === 'product' ? row.sku : mode === 'order' ? String(row.number)
      : mode === 'day' ? row.day : row.day.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const result = [...groups].map(([key, orders]) => ({ key, orders, ...summarize(orders, deductions) }));
  if (mode === 'day' || mode === 'month') return result.sort((a, b) => b.key.localeCompare(a.key));
  return result.sort((a, b) => Number(!!b.count) - Number(!!a.count) || Math.abs(b.delta) - Math.abs(a.delta));
}

export type Deviation = { row: CostOrder; name: string; unit: string; planned: number; actual: number; delta: number; score: number };

export function largestDeviations(rows: CostOrder[], excessOnly = false) {
  const materials: Deviation[] = [], time: Deviation[] = [], losses: Deviation[] = [];
  function add(list: Deviation[], row: CostOrder, name: string, unit: string, planned?: number, actual?: number) {
    if (planned == null || actual == null) return;
    const delta = Number((actual - planned).toFixed(8));
    if (!delta || (excessOnly && delta < 0)) return;
    // Comparar a variação relativa dos insumos evita somar ou ordenar kg, bobinas e peças como equivalentes.
    if (list === materials && !planned) return;
    list.push({ row, name, unit, planned, actual, delta, score: Math.abs(list === materials ? delta / planned : delta) });
  }
  for (const row of rows) {
    const { cost } = row;
    if (!cost.plan) continue;
    if (row.settled) {
      for (const item of consumption(cost).values()) {
        add(materials, row, item.sku, item.unit, item.expected, item.actual);
      }
    }
    add(time, row, row.sku, 'ms', measuredTime(cost.plan.time), measuredTime(cost.time));
    add(losses, row, row.sku, 'un.', cost.plan.losses, cost.losses);
  }
  const top = (items: Deviation[]) => items.sort((a, b) => b.score - a.score || b.row.number - a.row.number).slice(0, 3);
  return { materials: top(materials), time: top(time), losses: top(losses) };
}
