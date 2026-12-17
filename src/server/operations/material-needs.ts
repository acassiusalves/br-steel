import 'server-only';
import { commitments, precision } from '@/lib/pcp/material-release';
import { allocations } from '@/server/persistence/material-release';
import { z } from 'zod';
import { totalRequirements, type NeedsReport } from '@/lib/pcp/material-needs';
import { combineStock, inventoryItem, type StockRow } from '@/lib/supply-stock';
import type { AccessContext } from '@/server/access/types';
import { orderMaterials } from '@/server/persistence/postgres-material-needs';
import { requireOperation, requireWebPage, result } from './common';
import { localSupplies } from './engineering-materials';
import { orderCost } from '@/lib/pcp/material-cost';
import { productionMirror } from './supply-mirror';
import { finished } from '@/server/persistence/finished';
import { onHand } from '@/lib/finished/model';

const uuid = z.string().uuid();
const planned = z.object({
  sheetId: uuid, sku: z.string().trim().min(1).max(100),
  quantity: z.number().finite().positive().max(1_000_000).transform(n => Number(n.toFixed(5))).pipe(z.number().positive()),
}).strict();
const schema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('order'), id: uuid }).strict(),
  z.object({ scope: z.literal('batch'), id: uuid }).strict(),
  z.object({ scope: z.literal('open') }).strict(),
  z.object({ scope: z.literal('preview'), cut: z.boolean(), items: z.array(planned).min(1).max(5100) }).strict(),
]);

export function stockIssue(stock: StockRow, ref: string, unit: string) {
  if (stock.issue) return stock.issue;
  const remote = stock.remote;
  const remoteRef = remote && JSON.stringify([remote.semi ? 'semi' : 'bling', remote.account, remote.id]);
  const localRef = stock.local && JSON.stringify(['local', stock.local.id]);
  if (ref !== remoteRef && !(ref === localRef && stock.source === 'local')) return 'Vínculo alterado';
  if (stock.source === 'bling' && (remote?.inactive || remote?.unavailable)) return 'Cadastro indisponível';
  const current = stock.local?.unidade?.trim() || remote?.unit?.trim();
  if (current && current !== unit) return 'Unidade alterada';
  if (stock.estoqueAtual == null) return 'Saldo indisponível';
}

export async function materialStock(ctx: AccessContext, costing = false) {
  const [local, mirror, states] = await Promise.all([localSupplies(), productionMirror(ctx, costing), allocations.active()]);
  const stock = combineStock(local.map(inventoryItem), mirror.data, null);
  const holds = commitments(states);
  const parts = stock.filter(s => s.remote?.semi);
  if (parts.length) {
    const state = await finished.load(false);
    const products = new Map(state.products.map(p => [p.sku, p]));
    for (const s of parts) {
      const remote = s.remote!;
      const p = products.get(remote.sku);
      if (s.local || remote.inactive || remote.unavailable || (p &&
          (p.transit || p.blingId !== remote.id || p.semiAccount !== remote.account))) {
        s.issue = 'Revise o controle do semiacabado';
        continue;
      }
      if (!p) continue;
      s.lotDeposit = p.deposit;
      const locations = remote.locations.filter(l => l.id === p.deposit);
      const location = locations.length === 1 ? locations[0] : undefined;
      s.source = p.owner;
      s.location = location?.name ?? 'Dep. ' + p.deposit;
      const tracked = onHand(state.lots, p.sku);
      // O consumo já reduziu os lotes. O cálculo do saldo livre desconta a baixa
      // pendente do espelho uma vez, inclusive quando o ERP ainda não a registrou.
      const pending = holds.get(p.sku)?.pendingMirror ?? 0;
      s.estoqueAtual = p.owner === 'local' ? tracked :
        location?.physical == null ? null : Math.min(location.physical, tracked + pending);
      s.issue = s.estoqueAtual == null ? 'Saldo do depósito indisponível' : undefined;
    }
  }
  const bySku = new Map(stock.map(s => [s.supply.codigo, s]));
  return { bySku, warnings: mirror.warnings, holds };
}

export async function materialNeeds(ctx: AccessContext, raw: unknown) {
  requireOperation(ctx, 'producao:read', '/producao/ops');
  requireWebPage(ctx, '/insumos');
  requireOperation(ctx, 'insumos:read');
  const input = schema.parse(raw);
  const orders = await orderMaterials.read(input);
  const { totals, incomplete } = totalRequirements(orders);
  const report: NeedsReport = {
    rows: [], orderCount: orders.length, incomplete, legacy: orders.some(o => o.legacy), warnings: [],
  };
  if (input.scope === 'order' && ['Administrador', 'Operador'].includes(ctx.actor.role)) {
    const admin = ctx.actor.role === 'Administrador';
    report.controls = orders.flatMap(o => {
      if (!o.id || !o.number || !o.status || o.legacy || !o.recipe) return [];
      if (!o.recipe.materials.length && !(admin && o.recipe.operations?.length)) return [];
      const state = o.state ?? null;
      const costing = admin ? orderCost(state, precision(o.quantity - (o.losses ?? 0)), o.losses ?? 0,
        o.costSteps, o.recipe) : undefined;
      const visible = !admin && state ? {
        ...state,
        pending: state.pending && { ...state.pending, unitCost: undefined },
        events: state.events.filter(e => e.action !== 'price').map(e => ({ ...e, unitCost: undefined })),
      } : state;
      return [{ id: o.id, number: o.number, sku: o.sku, status: o.status, state: visible, costing }];
    });
  }
  if (!totals.length) return result(report, 'postgres');

  // A ausência de uma das fontes nunca autoriza trocar a origem ou somar os dois saldos.
  const { bySku, warnings, holds } = await materialStock(ctx);
  report.warnings = warnings;
  const selected = orders.flatMap(o => o.state ? [o.state] : []);
  const own = commitments(selected);
  const used = new Map<string, number>();
  const covered = new Map<string, number>();
  for (const state of selected) for (const line of state.lines) {
    used.set(line.sku, (used.get(line.sku) ?? 0) + line.consumed);
    const done = state.phase === 'settled' || state.phase === 'cancelled';
    covered.set(line.sku, (covered.get(line.sku) ?? 0) + (done ? line.planned : Math.min(line.planned, line.consumed)));
  }
  for (const { row, ref } of totals) {
    const item = bySku.get(row.sku);
    if (!item) row.issue = 'Revise a classificação e o vínculo';
    else {
      row.source = item.source === 'local' ? 'Local' : 'Bling · ' + item.location;
      if (item.source === 'bling') row.asOf = item.remote?.physicalAsOf ?? item.remote?.asOf;
      row.issue ??= stockIssue(item, ref, row.unit);
      if (!row.issue && item.estoqueAtual != null) {
        row.available = item.estoqueAtual;
        const hold = holds.get(row.sku);
        row.reserved = hold?.reserved ?? 0;
        row.pendingMirror = hold?.pendingMirror ?? 0;
        row.consumed = precision(used.get(row.sku) ?? 0);
        row.remaining = Math.max(0, precision(row.needed - (covered.get(row.sku) ?? 0)));
        row.free = precision(row.available - row.reserved - row.pendingMirror);
        const usable = Math.max(0, row.free + (own.get(row.sku)?.reserved ?? 0));
        row.missing = Math.max(0, precision(row.remaining - usable));
      }
    }
    report.rows.push(row);
  }
  const priority = (n: number | null) => n === null ? 1 : n > 0 ? 0 : 2;
  report.rows.sort((a,b) => priority(a.missing) - priority(b.missing) || a.name.localeCompare(b.name, 'pt-BR'));
  return result(report, 'mixed');
}
