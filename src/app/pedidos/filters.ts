import { monthRange, orderStage, type OrderRow } from '@/lib/finished/orders';
export const SHIPPING_TAB_LABELS = {
  all: 'Todos os pedidos',
  waiting: 'A separar',
  separating: 'Em separação',
  checked: 'Conferidos',
  problems: 'Problemas',
  done: 'Liberados',
  cancelled: 'Cancelados',
  today: 'Previsão para hoje',
  upcoming: 'Próximos dias',
  tracking: 'Com rastreio',
  transit: 'Em trânsito',
  final: 'Finalizados',
  external: 'A cargo do marketplace',
  undated: 'Sem previsão',
};
export type ShippingTab = keyof typeof SHIPPING_TAB_LABELS;
export type ShippingCounts = Record<ShippingTab, number>;
export const MAIN_SHIPPING_TABS: ShippingTab[] = ['all', 'waiting', 'separating', 'checked', 'problems'];
export const SECONDARY_SHIPPING_TABS: ShippingTab[] = [
  'done',
  'cancelled',
  'today',
  'upcoming',
  'tracking',
  'transit',
  'final',
  'external',
  'undated',
];
export const defaults = () => ({
  ...monthRange(),
  q: '',
  store: '',
  uf: '',
  invoice: '',
  printed: '',
  picked: '',
  status: '',
  service: '',
});
export type Filters = ReturnType<typeof defaults>;
export function inTab(r: OrderRow, t: ShippingTab, today: string) {
  switch (t) {
    case 'all':
      return true;
    case 'cancelled':
      return r.cancelled;
    case 'waiting':
      return orderStage(r) === 'A separar';
    case 'separating':
      return orderStage(r) === 'Em separação';
    case 'checked':
      return orderStage(r) === 'Conferido';
    case 'done':
      return !r.cancelled && r.released;
    case 'transit':
      return orderStage(r) === 'Em trânsito';
    case 'final':
      return orderStage(r) === 'Finalizado';
    case 'external':
      return orderStage(r) === 'A cargo do marketplace';
    case 'undated':
      return !r.cancelled && !r.fulfillment && !r.picked && (!r.expected || r.expected === '0000-00-00');
    case 'problems':
      return !r.cancelled && !r.fulfillment && !r.picked && !!r.blocked;
    case 'tracking':
      return !r.cancelled && r.tracking.length > 0;
    case 'today':
      return !r.cancelled && r.expected === today;
    case 'upcoming':
      return !r.cancelled && r.expected > today;
  }
}
export function filterRows(rows: OrderRow[], f: Filters) {
  const q = f.q.trim().toLowerCase();
  const yn = (a: string, b: boolean) => !a || a === (b ? 'Sim' : 'Não');
  return rows.filter(
    (r) =>
      (!f.uf || f.uf === r.uf) &&
      (!f.store || f.store === r.store) &&
      (!f.service || f.service === r.service) &&
      (!f.status || r.status === f.status) &&
      yn(f.invoice, !!r.invoice) &&
      yn(f.printed, r.printed) &&
      yn(f.picked, !!r.picked) &&
      (!q ||
        (q.startsWith('#')
          ? r.id === q.slice(1).replace(/^0+(?=\d)/, '')
          : [
              r.id,
              'BRP-' + r.id,
              r.reference,
              r.number,
              r.customer,
              r.store,
              r.pack,
              r.invoice,
              ...r.tracking,
              ...r.lines.flatMap((l) => [l.sku, l.name, ...l.needs.map((n) => n.sku)]),
            ]
              .join(' ')
              .toLowerCase()
              .includes(q))),
  );
}
