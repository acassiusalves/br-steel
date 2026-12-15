import { mlTime, pricing, rankOpportunity, type Campaign, type Opportunity } from '@/lib/ml-promotions';
import { campaignKey, normalizeSearch } from './promotion-display';

export type OfferRow = { campaign: Campaign; item: Opportunity; rank: ReturnType<typeof rankOpportunity> };
export type OfferGroup = { itemId: string; rows: OfferRow[]; unitCost?: number };
export type View = 'quick' | 'campaigns' | 'coupons';
export const sortLabels = {
  priority: 'Prioridade de revisão', deadline: 'Prazo mais próximo', meli: 'Maior aporte do Mercado Livre',
  discount: 'Maior desconto', stock: 'Maior estoque', margin: 'Maior margem estimada',
} as const;
export type Sort = keyof typeof sortLabels;
export const taskLabels = {
  compare: 'Comparar propostas', sponsor: 'Com aporte do Mercado Livre', ending: 'Prazos próximos',
  lightning: 'Ofertas relâmpago', participating: 'Acompanhar participações', stock: 'Revisar estoque',
} as const;
export type Task = keyof typeof taskLabels;
export type Filters = {
  campaign: string; type: string; status: string; listing: string; sort: Sort;
  task: Task | ''; priority: boolean; subsidy: boolean; query: string;
};
export const freshFilters: Filters = {
  campaign: '', type: '', status: '', listing: '', sort: 'priority', task: '', priority: false, subsidy: false, query: '',
};

export const isCoupon = (campaign: Campaign) => campaign.type === 'SELLER_COUPON_CAMPAIGN';
export const hasSubsidy = (row: OfferRow) => (row.item.meliPercentage ?? 0) > 0;
export const isParticipating = (row: OfferRow) => ['pending', 'programmed', 'started', 'active'].includes(row.item.status);

export function deadline(row: OfferRow) {
  const dates = [row.item.end, row.campaign.end];
  if (row.item.status === 'candidate') dates.push(row.campaign.deadline);
  return Math.min(...dates.map(date => date ? mlTime(date) : Infinity).filter(Number.isFinite));
}

export function groupRows(rows: OfferRow[], costs: Record<string, number>) {
  const groups = new Map<string, OfferGroup>();
  for (const row of rows) {
    const { itemId } = row.item;
    const group = groups.get(itemId) ?? { itemId, rows: [], unitCost: costs[itemId] };
    group.rows.push(row);
    groups.set(itemId, group);
  }
  return [...groups.values()];
}

export function matchesTask(task: Task, row: OfferRow, group: OfferGroup, now: number) {
  switch (task) {
    case 'compare': return group.rows.length > 1;
    case 'sponsor': return hasSubsidy(row);
    case 'ending': return row.rank.score > 0 && deadline(row) <= now + 72 * 3600000;
    case 'lightning': return ['SMART_LIGHTNING', 'LIGHTNING'].includes(row.campaign.type);
    case 'participating': return isParticipating(row);
    case 'stock': return row.item.status === 'candidate' && (row.item.stock === null || row.item.stock < Math.max(1, row.item.minStock ?? 1));
  }
}

function orderValue(sort: Sort, row: OfferRow, unitCost?: number) {
  switch (sort) {
    case 'priority': return row.rank.score;
    case 'deadline': return -deadline(row);
    case 'meli': return row.item.meliPercentage ?? -Infinity;
    case 'discount': return pricing(row.item).discount ?? -Infinity;
    case 'stock': return row.item.stock ?? -Infinity;
    case 'margin': return pricing(row.item, undefined, unitCost).margin ?? -Infinity;
  }
}

export function selectGroups(groups: OfferGroup[], filters: Filters, now: number) {
  const query = normalizeSearch(filters.query.replace(/^\s*#/, ''));
  const output: OfferGroup[] = [];
  for (const group of groups) {
    const rows = group.rows.filter(row => {
      const { item, campaign } = row;
      return (!filters.campaign || campaignKey(campaign) === filters.campaign)
        && (!filters.type || campaign.type === filters.type)
        && (!filters.status || item.status === filters.status)
        && (!filters.listing || item.listingStatus === filters.listing)
        && (!filters.priority || row.rank.score > 0)
        && (!filters.subsidy || hasSubsidy(row))
        && (!filters.task || matchesTask(filters.task, row, group, now))
        && (!query || [item.itemId, item.sku, item.title].some(v => v && normalizeSearch(v).includes(query)));
    });
    if (!rows.length || (filters.task === 'compare' && rows.length < 2)) continue;
    rows.sort((a, b) => orderValue(filters.sort, b, group.unitCost) - orderValue(filters.sort, a, group.unitCost)
      || b.rank.score - a.rank.score);
    output.push({ ...group, rows });
  }
  return output.sort((a, b) => orderValue(filters.sort, b.rows[0], b.unitCost) - orderValue(filters.sort, a.rows[0], a.unitCost)
    || b.rows[0].rank.score - a.rows[0].rank.score || a.itemId.localeCompare(b.itemId));
}
