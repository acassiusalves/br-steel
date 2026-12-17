import { classifications } from './classification';
import type { Movement, Needed, Product, State } from './model';
import type { SaleOrder } from '@/types/sale-order';

export type Part = { sku: string; quantity: number };
export type Binding = {
  scope: 'line' | 'store';
  key: string;
  source: string;
  parts: Part[];
};
export type Workflow = { steps: string[]; hold: string[]; sheet: boolean; separate: boolean };
export const initialFlow: Workflow = { steps: [], hold: [], sheet: false, separate: false };
export type OrderEvent =
  | { flow: Workflow }
  | { ids: string[]; checkpoint: string; flowId: string; revisions: Record<string, string> }
  | { binding: Binding }
  | { ids: string[]; parcel: string; revisions: Record<string, string> }
  | { ids: string[]; step: 'separate' | 'release' | 'sheet' | 'reset'; proofs?: Record<string, string> };
export type OrderLine = {
  id: string;
  sku: string;
  name: string;
  quantity: number;
  price: number;
  image?: string;
  productId?: number;
  needs: Needed[];
  error?: string;
  editable: boolean;
  suggestions?: Part[];
  binding?: Omit<Binding, 'key'> & { key?: string };
  direct?: string;
};
export type OrderRow = {
  id: string;
  number: string;
  reference: string;
  store: string;
  date: string;
  status: string;
  customer: string;
  uf: string;
  city: string;
  total: number;
  invoice: string;
  invoiceUrl?: string;
  freight: number;
  tracking: string[];
  pack?: string;
  manualPack?: boolean;
  sample?: boolean;
  fixture?: boolean;
  nextStep?: string;
  gate?: string;
  service: string;
  expected: string;
  fee: number;
  paidIn: number;
  lines: OrderLine[];
  printed: boolean;
  picked?: string;
  separating: boolean;
  released: boolean;
  blocked?: string;
  fulfillment?: 'Em trânsito' | 'Finalizado' | 'A cargo do marketplace';
  cancelled: boolean;
  revision: string;
  timeline: { name: string; at: string }[];
};
export type OrdersData = {
  rows: OrderRow[];
  products: Pick<Product, 'sku' | 'name' | 'deposit' | 'owner' | 'kind'>[];
  availability: Record<string, { open: number; quantity: number; deposit: number; owner: Product['owner'] }>;
  flow: Workflow;
  canCreateOP: boolean;
  version: number;
  manage: boolean;
  canPick: boolean;
  canPlan: boolean;
  suggestionsUnavailable: boolean;
};
export const orderApi = '/api/operations/pedidos';
export function monthRange() {
  const now = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  return { from: now.slice(0, 8) + '01', to: now };
}
export function orderStage(row: OrderRow) {
  if (row.cancelled) return 'Cancelado';
  if (row.fulfillment) return row.fulfillment;
  if (row.released) return 'Liberado';
  if (row.picked) return 'Conferido';
  if (row.blocked) return 'Revisar';
  return row.separating ? 'Em separação' : 'A separar';
}
export function orderKey(o: SaleOrder, i: SaleOrder['itens'][number], scope: Binding['scope']) {
  return JSON.stringify([
    o.loja?.id ?? null,
    i.codigo?.trim() || '',
    i.produto?.id ?? null,
    ...(scope === 'line' ? [o.id, i.id, i.descricao, i.quantidade] : []),
  ]);
}
export function orderIndex(state: State, account: string) {
  const flowEvent = state.events.find((e) => e.orderEvent && 'flow' in e.orderEvent);
  const flow =
    flowEvent?.orderEvent && 'flow' in flowEvent.orderEvent ? flowEvent.orderEvent.flow : initialFlow;
  const parcels = new Map<string, { ids: string[]; parcel: string; revisions: Record<string, string> }>();
  const bindings = new Map<string, Binding>(),
    history = new Map<string, Movement[]>(),
    undone = new Set<string>();
  for (const e of state.events) {
    if (e.action === 'undo' && e.ref) undone.add(e.ref);
    const effect = e.orderEvent;
    if (effect && 'binding' in effect && !bindings.has(effect.binding.key))
      bindings.set(effect.binding.key, effect.binding);
    const ids = effect && 'ids' in effect ? effect.ids : e.order ? [e.order] : [];
    for (const id of ids) {
      if (effect && 'parcel' in effect && !parcels.has(id)) parcels.set(id, effect);
      const list = history.get(id) ?? [];
      list.push(e);
      history.set(id, list);
    }
  }
  const identities = new Map(state.products.filter((p) => p.blingId).map((p) => [p.blingId, p.sku]));
  return {
    flow,
    parcels,
    flowId: flowEvent?.id ?? '',
    bindings,
    history,
    undone,
    identities,
    tags: classifications(state.events, account),
    products: new Map(state.products.map((p) => [p.sku, p])),
  };
}
export type OrderIndex = ReturnType<typeof orderIndex>;
export function orderProgress(index: OrderIndex, id: string) {
  const events = index.history.get(id) ?? [];
  const pick = events.find((e) => e.action === 'pick' && !index.undone.has(e.id));
  const step = events.find(
    (e) =>
      (e.orderEvent && 'step' in e.orderEvent && e.orderEvent.step !== 'sheet') ||
      e.action === 'pick' ||
      e.action === 'undo',
  )?.orderEvent;
  const stage = step && 'step' in step ? step.step : null;
  return {
    picked: pick?.at,
    released: !!pick && stage === 'release',
    separating: !pick && stage === 'separate',
    printed: events.some((e) => e.orderEvent && 'step' in e.orderEvent && e.orderEvent.step === 'sheet'),
    timeline: events.slice(0, 12).map((e) => ({ name: e.note, at: e.at })),
  };
}

// Bloqueia divergências explícitas de medida em vínculos simples. Outras variações exigem revisão humana.
export function conflictingSize(sold: string, physical: string) {
  const values = (name: string) =>
    [...name.matchAll(/\b(\d+(?:[.,]\d+)?)\s*mm\b/gi)].map((m) => Number(m[1].replace(',', '.')));
  const a = values(sold),
    b = values(physical);
  return a.length === 1 && b.length === 1 && a[0] !== b[0];
}
export function resolveLine(o: SaleOrder, i: SaleOrder['itens'][number], index: OrderIndex): OrderLine {
  const sku = i.codigo?.trim() || '',
    id = i.id ? String(i.id) : 'sku:' + sku;
  const base: OrderLine = {
    id,
    sku,
    name: i.descricao || sku,
    price: i.valor,
    quantity: i.quantidade,
    image: typeof i.imagemUrl === 'string' && /^https:\/\//i.test(i.imagemUrl) ? i.imagemUrl : undefined,
    productId: i.produto?.id,
    needs: [],
    editable: false,
  };
  const fail = (error: string, editable = false): OrderLine => ({ ...base, error, editable });
  if (!Number.isSafeInteger(i.quantidade) || i.quantidade < 1) return fail('Quantidade inválida.');
  if (index.tags.supplies.has(sku) || (i.produto?.id && index.tags.byId(Number(i.produto.id))?.value === 'supply'))
    return fail('Item marcado como insumo. Revise a classificação em Produtos.');
  if (index.tags.semiBySku.has(sku) || (i.produto?.id && index.tags.byId(Number(i.produto.id))?.value === 'semi'))
    return fail('Semiacabado reservado para produção. Picking de venda indisponível.');
  const exact = index.products.get(sku);
  // Pedidos antigos sem ID de linha só admitem um SKU próprio e inequívoco.
  if (
    i.id
      ? o.itens.filter((l) => l.id === i.id).length !== 1
      : !exact || o.itens.filter((l) => l.codigo?.trim() === sku).length !== 1
  )
    return fail('Linha sem identificação única.');
  const specific = index.bindings.get(orderKey(o, i, 'line'));
  const link = specific?.parts.length ? specific : index.bindings.get(orderKey(o, i, 'store'));
  const binding = link?.parts.length ? link : undefined;
  if (binding) base.binding = binding;
  const registered = index.identities.get(i.produto?.id);
  if (
    registered &&
    registered !== sku &&
    (!binding ||
      binding.parts.length !== 1 ||
      binding.parts[0].sku !== registered ||
      binding.parts[0].quantity !== 1)
  )
    return fail('O ID Bling já identifica ' + registered + '. Confira o produto vendido.', !exact);
  if (exact && binding) return fail('O SKU passou a ter cadastro próprio. Revise o vínculo.', true);
  if (!exact && !binding) return fail('Vincule o produto ao estoque.', true);
  const parts = exact ? [{ sku, quantity: 1 }] : binding!.parts;
  const needs: Needed[] = [];
  for (const part of parts) {
    const p = index.products.get(part.sku);
    if (!p || p.transit || p.semiAccount) return fail('Cadastro indisponível ou em transferência.', !!binding);
    if (p.kind === 'virtual' && !exact) return fail('Selecione os componentes físicos do kit.', true);
    const kit = p.kind === 'virtual' || parts.length > 1 || part.quantity !== 1;
    if (!kit && binding && conflictingSize(base.name, p.name))
      return fail('Medidas em milímetros divergentes. Confira o produto físico.', true);
    if (!kit && p.blingId && i.produto?.id && p.blingId !== Number(i.produto.id))
      return fail('ID Bling incompatível com o produto.', !!binding);
    if (!exact && p.owner === 'bling' && (!i.produto?.id || p.blingId !== Number(i.produto.id)))
      return fail('Confira o vínculo oficial do Bling antes da separação.', true);
    const pieces = p.kind === 'virtual' ? p.parts : [part];
    if (!pieces?.length) return fail('Kit sem composição.');
    for (const piece of pieces) {
      const target = index.products.get(piece.sku);
      const quantity = piece.quantity * i.quantidade;
      if (
        !target ||
        target.kind !== 'final' ||
        target.semiAccount ||
        target.transit ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1
      )
        return fail('Componente inválido ou em transferência.', !!binding);
      if (!i.id) {
        needs.push({ sku: piece.sku, quantity, orderSku: sku });
        continue;
      }
      needs.push({
        orderSku: sku,
        sku: piece.sku,
        quantity,
        lineId: id,
        kit,
        productId: i.produto?.id,
        alias: !kit && !exact && !!sku,
      });
    }
  }
  return { ...base, needs, binding, editable: !!binding, direct: exact?.sku };
}

export function physicalDemand(orders: OrderRow[]) {
  const demand = new Map<string, { sku: string; quantity: number; orders: Set<string> }>();
  for (const order of orders)
    if (!order.cancelled && !order.picked && !order.blocked)
      for (const n of order.lines.flatMap((l) => l.needs)) {
        const item = demand.get(n.sku) ?? { sku: n.sku, quantity: 0, orders: new Set<string>() };
        item.quantity += n.quantity;
        item.orders.add(order.id);
        demand.set(n.sku, item);
      }
  return [...demand.values()].sort((a, b) => b.quantity - a.quantity);
}
