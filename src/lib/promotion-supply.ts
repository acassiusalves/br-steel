import { rankOpportunity, type Campaign, type Opportunity } from './ml-promotions';

export type SupplyRow = {
  sku: string; stock: number | null; minimum: number | null; sold: number | null;
  inProduction: number | null; issue: string | null;
};
export type SupplySnapshot = {
  asOf: string; from: string; to: string; warnings: string[]; rows: SupplyRow[]; pendingInvoices?: number;
};
export type SupplyPage = {
  accountId: string; campaign: Campaign; items: Opportunity[]; nextCursor: string | null;
  partial: boolean; warnings: string[]; total: number | null;
};
export type SupplyOptions = { reserveDays: number; excessDays: number; project: boolean };
export type SupplyOffer = {
  accountId: string; campaign: Campaign; item: Opportunity; score: number; reasons: string[];
  eligible: boolean; limit: number | null;
};
export type SupplyGroup = {
  key: string; sku: string | null; title: string; thumbnail: string | null;
  stock: number | null; minimum: number | null; sold: number | null; inProduction: number | null;
  available: number | null; coverage: number | null; keep: number | null; extra: number | null;
  projected: boolean; belowReserve: boolean; kind: 'now' | 'later' | 'slow' | 'risk' | 'hold' | 'full' | 'review' | 'projected';
  reason: string; offers: SupplyOffer[]; listingCount: number; fullCount: number;
};
type Candidate = Pick<SupplyOffer, 'accountId' | 'campaign' | 'item'>;
const listingKey = (entry: Candidate) => JSON.stringify([entry.accountId, entry.item.itemId]);

function decide(rows: Candidate[], row: SupplyRow | undefined, key: string, options: SupplyOptions, now: number): SupplyGroup {
  const { sku, title, thumbnail } = rows[0].item;
  const { stock = null, minimum = null, sold = null, inProduction = null } = row ?? {};
  const projected = options.project && (inProduction ?? 0) > 0;
  const available = stock === null ? null : stock + (projected ? inProduction! : 0);
  const keep = minimum === null || sold === null ? null : Math.ceil(Math.max(minimum, sold * options.reserveDays / 84));
  const coverage = available !== null && sold !== null && sold > 0 ? available * 84 / sold : null;
  const extra = available === null || keep === null ? null : Math.max(0, Math.floor(available - keep));
  const listings = new Map(rows.map(entry => [listingKey(entry), entry.item.logistics]));
  const fullCount = [...listings.values()].filter(value => value === 'full').length;
  const belowReserve = available !== null && (keep ?? minimum) !== null && available < (keep ?? minimum)!
    && rows.some(r => r.item.logistics === 'local');
  const canUseStock = row && !row.issue && sold !== null && sold > 0 && keep !== null;
  const exceeds = (balance: number) => canUseStock && balance * 84 > sold! * options.excessDays && balance >= keep! + 1;
  const offers = rows.map(entry => {
    const { item, campaign } = entry;
    const { score, reasons } = rankOpportunity(item, campaign, now);
    const local = item.logistics === 'local' && item.listingStatus === 'active';
    const limit = canUseStock && local && extra !== null && item.stock !== null
      ? Math.max(0, Math.min(extra, item.stock, item.maxStock ?? Infinity)) : null;
    const eligible = score > 0 && limit !== null && limit >= Math.max(1, item.minStock ?? 1)
      && available !== null && !!exceeds(available);
    if (!local) reasons.unshift(item.logistics === 'full' ? 'Full tem saldo próprio.' : 'Confira logística e situação do anúncio.');
    else if (score && !eligible) reasons.unshift('Sem excedente confirmado para esta oferta.');
    return { ...entry, score, reasons, eligible, limit };
  }).sort((a,b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score);
  const group = {
    key, sku, title, thumbnail: thumbnail ?? null, stock, minimum, sold, inProduction, available,
    coverage, keep, extra, projected, belowReserve, offers, listingCount: listings.size, fullCount,
  };
  const status = (kind: SupplyGroup['kind'], reason: string): SupplyGroup => ({ ...group, kind, reason });
  if (!sku) return status('review', 'SKU ausente ou divergente nas variações. Confira o vínculo do anúncio.');
  if (fullCount === listings.size) return status('full', 'Este produto só tem ofertas Full no recorte. Confira o saldo no centro de distribuição.');
  if (!rows.some(r => r.item.logistics === 'local')) return status('review', 'Logística local não confirmada.');
  if (row?.issue || stock === null || keep === null || available === null || sold === null) {
    return status('review', row?.issue || 'Sem saldo, mínimo ou histórico confiável para este SKU.');
  }
  if (sold === 0 && belowReserve) return status('risk', 'Saldo abaixo do estoque mínimo, mesmo sem vendas no período.');
  if (sold === 0) return available > keep
    ? status('slow', 'Sem vendas em 84 dias. Confira o giro e o custo antes de definir o desconto.')
    : status('hold', 'Sem histórico de vendas e sem saldo acima do mínimo.');
  if (offers.some(offer => offer.eligible)) {
    return projected
      ? status('projected', 'Excedente projetado. Aguarde a entrada no Bling e recalcule antes de participar.')
      : status('now', 'Há oferta compatível acima da reserva. O excedente é compartilhado entre anúncios e contas. Confira custo e margem.');
  }
  const future = stock + (inProduction ?? 0);
  if (!projected && future > stock && exceeds(future) && offers.some(({ item, score }) =>
    score > 0 && item.logistics === 'local' && item.listingStatus === 'active' &&
    Math.min(Math.floor(future - keep), item.stock ?? 0, item.maxStock ?? Infinity) >= Math.max(1, item.minStock ?? 1))) {
    return status('later', 'A reposição pode gerar excedente. Simule a entrada e confira o prazo da campanha.');
  }
  if (available < keep) return status('risk', 'Saldo abaixo da reserva. Evite ampliar a demanda antes de recompor o estoque.');
  if (exceeds(available)) return status('review', 'Há excedente, mas nenhuma oferta compatível foi confirmada neste recorte.');
  return status('hold', 'Sem excesso pelos critérios de cobertura e reserva.');
}

/** Cada anúncio pode ter várias ofertas. O saldo pertence ao SKU, nunca à soma de anúncios. */
export function groupSupply(pages: SupplyPage[], supply: SupplyRow[], options: SupplyOptions, now = Date.now()) {
  const facts = new Map(supply.map(row => [row.sku, row]));
  const groups = new Map<string, Candidate[]>();
  const seen = new Set<string>();
  for (const { accountId, campaign, items } of pages) for (const item of items) {
    const row = { accountId, campaign, item };
    const id = JSON.stringify([listingKey(row), campaign.type, campaign.promotionId, item.offerId]);
    if (seen.has(id)) continue;
    seen.add(id);
    const key = item.sku ? 'sku:' + item.sku : 'item:' + listingKey(row);
    const entries = groups.get(key) ?? [];
    entries.push(row);
    groups.set(key, entries);
  }
  const order = { now: 0, projected: 1, later: 2, slow: 3, review: 4, hold: 5, full: 6, risk: 7 };
  return Array.from(groups, ([key, entries]) => decide(entries, facts.get(entries[0].item.sku ?? ''), key, options, now))
    .sort((a,b) => order[a.kind] - order[b.kind] || b.offers[0].score - a.offers[0].score ||
      (b.coverage ?? 0) - (a.coverage ?? 0) || a.key.localeCompare(b.key));
}
