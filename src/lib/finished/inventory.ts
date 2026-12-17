import { lotValueCents, type CatalogItem, type Lot, type Overview, type Product } from './model';

const byName = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

type Filters = {
  source: string;
  depot: string;
  term: string;
  onlyMissingCost: boolean;
  classification: string;
};

type Position = {
  sku: string;
  name: string;
  gtin?: string;
  group?: string;
  owner: Product['owner'];
  account?: string;
  deposit?: number;
  warehouse: string;
  physical: number | null;
  virtual: number | null;
  lots: Lot[];
  catalogCost?: number;
  category: 'semi' | 'finished' | 'manual' | 'automatic';
  transit?: boolean;
};

function quantify(position: Position, admin: boolean) {
  const { physical, lots, catalogCost, owner } = position;
  const tracked = lots.reduce((sum, l) => sum + l.remaining, 0);
  const difference = owner === 'bling' && physical !== null && lots.length ? physical - tracked : null;
  // O custo cadastral é uma referência apenas para saldos sem lote. Não cobre
  // diferenças de contagem nem substitui um custo de produção desconhecido.
  let cents: number | undefined;
  if (admin && physical !== null && physical > 0) {
    if (lots.length && tracked === physical && lots.every(l => lotValueCents(l) != null))
      cents = lots.reduce((sum, l) => sum + lotValueCents(l)!, 0);
    else if (!lots.length && catalogCost != null && catalogCost > 0)
      cents = Math.round(catalogCost * physical * 100);
  }
  const missing = admin && physical !== null && physical > 0 && cents == null;
  return { ...position, tracked, difference, cents, missing };
}

export function eligibleForInventory(item: CatalogItem) {
  return item.active && item.format !== 'V' && !item.conflict && !item.ambiguous && !item.unkeyed &&
    !!item.sku.trim() && item.classification !== 'supply' && !item.excludedFromInventory;
}

export function inventoryView(data: Overview, filters: Filters) {
  const { source, depot, term, classification, onlyMissingCost } = filters;
  const semi = classification === 'semi';
  const search = term.trim().toLocaleLowerCase('pt-BR');
  const matches = (...fields: unknown[]) => fields.join(' ').toLocaleLowerCase('pt-BR').includes(search);
  const products = new Map(data.products.map(p => [p.sku, p]));
  const catalog = new Map(data.catalog.map(item => [item.sku, item]));
  const linked = new Set(data.products.map(p => p.blingId));
  const balances = new Map(data.balances.map(r => [r.sku, r.balance]));
  const active = new Map<string, Lot[]>();
  const deposits = new Map<number, string>();
  const positions: Position[] = [];
  const pending = new Set<string>();
  for (const lot of data.lots) {
    if (lot.status === 'pending') pending.add(lot.sku);
    if (lot.status !== 'active' || lot.remaining <= 0) continue;
    const p = products.get(lot.sku);
    if (!p || p.owner !== lot.owner || p.account !== lot.account || p.deposit !== lot.deposit) continue;
    const list = active.get(lot.sku) ?? [];
    list.push(lot);
    active.set(lot.sku, list);
  }

  // O cadastro operacional fixa a origem e o depósito. O total da conta nunca
  // substitui a leitura desse depósito e um lote Bling não é uma segunda entrada.
  for (const p of data.products) {
    if (p.kind === 'virtual' || !!p.semiAccount !== semi) continue;
    deposits.set(p.deposit, 'Dep. ' + p.deposit);
    const lots = active.get(p.sku) ?? [];
    const item = catalog.get(p.sku);
    if (item?.classification === 'supply' || item?.excludedFromInventory) continue;
    const balance = p.owner === 'bling' ? balances.get(p.sku) : undefined;
    positions.push({
      sku: p.sku, name: p.name, gtin: p.gtin, group: p.group,
      account: p.account, owner: p.owner, deposit: p.deposit, warehouse: 'Dep. ' + p.deposit,
      physical: p.owner === 'local' ? lots.reduce((n, l) => n + l.remaining, 0) : balance?.physical ?? null,
      virtual: balance?.virtual ?? null, lots, category: semi ? 'semi' : 'finished', transit: !!p.transit,
      catalogCost: balance && item && item.id === p.blingId && eligibleForInventory(item) ? item.cost : undefined,
    });
  }

  // Sem cadastro operacional, mostrar somente a leitura, sem criar produto ou lote.
  for (const item of data.ledger ? data.catalog : []) {
    if ((item.classification === 'semi') !== semi || !eligibleForInventory(item) || products.has(item.sku) || linked.has(item.id)) continue;
    for (const d of item.locations ?? []) deposits.set(d.id, d.name);
    const location = depot ? item.locations?.find(d => String(d.id) === depot) : undefined;
    if (depot && !location) continue;
    positions.push({
      sku: item.sku, name: item.name, gtin: item.gtin, owner: 'bling',
      deposit: location?.id, warehouse: location?.name ?? 'Todos os depósitos',
      physical: location ? location.physical : item.physical,
      virtual: location ? location.virtual : item.virtual,
      catalogCost: item.cost, lots: [],
      category: semi ? 'semi' : item.savedClassification === 'product' ? 'manual' : 'automatic',
    });
  }

  const rows = positions.filter(p =>
    (!source || p.owner === source) && (!depot || String(p.deposit) === depot) &&
    (!classification || p.category === classification) &&
    (!search || matches(p.sku, p.name, p.gtin, p.group, p.account, p.warehouse, p.deposit) ||
      p.lots.some(l => matches(l.serial, l.code, l.opNumber, l.document, l.proof)))
  ).map(p => quantify(p, data.admin))
    .filter(p => !onlyMissingCost || p.missing)
    .sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.sku, b.sku));
  const lots = rows.flatMap(p => p.lots);
  const totals = { quantity: 0, withoutCost: 0, valued: 0, cents: 0, unknown: 0, pending: 0 };
  const places = new Set<number>();
  for (const row of rows) {
    if (row.deposit != null) places.add(row.deposit);
    if (row.physical === null) totals.unknown++;
    else totals.quantity += row.physical;
    if (row.missing) totals.withoutCost += row.physical!;
    if (row.cents != null) {
      totals.cents += row.cents;
      totals.valued += row.physical!;
    }
    if (row.transit || pending.has(row.sku) || row.physical === null || row.difference) totals.pending++;
  }
  return { rows, lots, totals, deposits, places: places.size };
}
