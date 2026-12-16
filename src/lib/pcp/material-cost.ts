import { timeCost, type TimedStep, type TimeCost } from './time-cost';
import type { Recipe } from './material-needs';
import type { MaterialState } from './material-release';

export type CostItem = {
  sku: string; name: string; unit: string; quantity: number;
  source: 'local' | 'bling' | 'manual'; unitCost?: number;
};
export type ProductionPlan = {
  sheet: string; quantity: number; losses?: number; good?: number;
  items: Pick<CostItem, 'sku' | 'name' | 'unit' | 'quantity' | 'unitCost'>[];
  materialsCents?: number; time?: TimeCost; totalCents?: number;
};
export type MaterialCost = {
  plan?: ProductionPlan;
  good: number; losses: number; items: CostItem[];
  totalCents?: number; materialsCents?: number; time?: TimeCost;
};

// Quantidade e preço têm até oito casas. Arredondar somente o total da OP.
const fixed = (value: number) => BigInt(value.toFixed(8).replace('.', ''));
const divisor = BigInt('100000000000000');
function sumMaterials(items: ProductionPlan['items']) {
  if (!items.length || items.some(i => !i.unitCost || i.unitCost <= 0)) return;
  const amount = items.reduce((sum, item) => sum + fixed(item.quantity) * fixed(item.unitCost!), BigInt(0));
  const cents = Number((amount + divisor / BigInt(2)) / divisor);
  return Number.isSafeInteger(cents) ? cents : undefined;
}

function combinedCents(materials: number | undefined, time: TimeCost) {
  if (!time.complete || materials == null) return;
  const total = materials + time.laborCents + time.energyCents + time.overheadCents;
  return Number.isSafeInteger(total) ? total : undefined;
}

// A ficha descreve o lote bruto. A perda reduz o rendimento, sem multiplicar os insumos outra vez.
export function productionPlan(recipe: Recipe, quantity: number): ProductionPlan {
  const scale = quantity / recipe.base;
  const losses = recipe.lossPercent == null ? undefined : Number((quantity * recipe.lossPercent / 100).toFixed(8));
  const items = recipe.materials.map(m => ({
    sku: m.sku, name: m.name, unit: m.unit, unitCost: m.plannedCost,
    quantity: Number((m.quantity * scale).toFixed(8)),
  }));
  const materialsCents = sumMaterials(items);
  const time = recipe.operations && timeCost(recipe.operations.map(op => ({
    operationId: op.operationId, name: op.name, rates: op.rates, calendar: false, pausedMs: 0,
    activeMs: op.plannedMinutes == null ? null : Math.round(op.plannedMinutes * scale * 60000),
  })));
  return { sheet: recipe.code, quantity, losses, good: losses == null ? undefined : Number((quantity - losses).toFixed(8)),
    items, materialsCents, time, totalCents: time ? combinedCents(materialsCents, time) : undefined };
}

export function materialCost(state: MaterialState, good: number, losses: number): MaterialCost {
  const items: CostItem[] = [];
  const lines = new Map(state.lines.map(l => [l.sku, l]));
  const consumed = new Map<string, bigint>();
  const prices = new Map<string, number>();
  // Uma correção vale apenas para baixas anteriores ainda sem preço.
  for (const event of [...state.events].reverse()) {
    if (!event.sku) continue;
    const line = lines.get(event.sku);
    if (!line) continue;
    if (event.action === 'price' && event.unitCost) prices.set(event.sku, event.unitCost);
    if (event.action !== 'consume' || !event.quantity) continue;
    const unitCost = event.unitCost ?? prices.get(event.sku);
    const quantity = fixed(event.quantity);
    consumed.set(event.sku, (consumed.get(event.sku) ?? BigInt(0)) + quantity);
    items.push({ sku: line.sku, name: line.name, unit: line.unit, quantity: event.quantity,
      source: !event.unitCost && unitCost ? 'manual' : line.source, unitCost });
  }
  const result: MaterialCost = { good, losses, items: items.reverse() };
  if (state.lines.every(l => (consumed.get(l.sku) ?? BigInt(0)) === fixed(l.consumed))) {
    result.totalCents = sumMaterials(items);
  }
  return result;
}

export function orderCost(state: MaterialState | null, good: number, losses: number, steps?: TimedStep[] | null, recipe?: Recipe | null): MaterialCost {
  const materials: MaterialCost = state ? materialCost(state, good, losses) : { good, losses, items: [] };
  if (recipe && (recipe.materials.length || recipe.operations?.length)) materials.plan = productionPlan(recipe, Number((good + losses).toFixed(8)));
  if (!steps?.length) return materials;
  const time = timeCost(steps);
  const materialsCents = materials.totalCents;
  return { ...materials, materialsCents, time, totalCents: combinedCents(materialsCents, time) };
}

// Diferenças entre totais acumulados conservam os centavos nas entradas e saídas parciais.
export function proportionalCents(cents: number, units: number, total: number) {
  const denominator = BigInt(total);
  return Number((BigInt(cents) * BigInt(units) + denominator / BigInt(2)) / denominator);
}
