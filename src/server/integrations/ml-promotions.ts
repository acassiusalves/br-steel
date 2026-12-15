import 'server-only';

import type { Campaign, Opportunity, PreviewInput } from '@/lib/ml-promotions';
import { LISTING_TYPE_MAP } from '@/lib/ml-utils';
import { OperationError } from '@/server/operations/common';
import {
  asNumber, asRecord, asString, PromotionProviderError, type PromotionSeller,
} from './ml-promotions-client';

const pageSize = 50;
const pageLimit = 20;
const providerIdPattern = /^[a-zA-Z0-9_-]{1,160}$/;
const itemIdPattern = /^MLB[0-9]{5,20}$/;
const appVersion = 'v2';

export type CampaignIdentity = Pick<Campaign, 'promotionId' | 'type'>;
export type Listing = {
  logistics: NonNullable<Opportunity['logistics']>;
  itemId: string;
  title: string;
  sku: string | null;
  stock: number | null;
  status: string | null;
  currency: string | null;
  thumbnail: string | null;
  listingType: string | null;
  freeShipping: boolean | null;
  categoryId: string | null;
  listingTypeId: string | null;
  shippingMode: string | null;
  logisticType: string | null;
  condition: string | null;
};
export type CampaignOffer = Omit<Opportunity, 'actions' | 'blockedReason'> & {
  flexible: boolean;
  reservedStock: number | null;
  loyaltyPrice: number | null;
  listingStatus: string | null;
  referenceId: string | null;
};

function providerId(value: unknown) {
  const id = asString(value);
  return id && providerIdPattern.test(id) ? id : null;
}

function positive(value: unknown) {
  const number = asNumber(value);
  return number !== null && number > 0 ? number : null;
}

function units(value: unknown) {
  const number = asNumber(value);
  return number !== null && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function status(value: unknown) {
  return (asString(value) || asString(asRecord(value).id))?.toLowerCase() || 'unknown';
}

function normalizeCampaign(value: unknown): Campaign | null {
  const row = asRecord(value);
  const benefits = asRecord(row.benefits);
  const promotionId = providerId(row.id);
  const type = asString(row.type);
  if (!promotionId || !type || !/^[A-Z0-9_]{1,60}$/.test(type)) return null;
  return {
    promotionId,
    type,
    name: asString(row.name) || type,
    status: status(row.status),
    start: asString(row.start_date),
    end: asString(row.finish_date) || asString(row.end_date),
    deadline: asString(row.deadline_date),
    meliPercentage: asNumber(benefits.meli_percent),
    sellerPercentage: asNumber(benefits.seller_percent),
  };
}

function resultRows(response: unknown) {
  if (Array.isArray(response)) return { rows: response as unknown[], paging: {} };
  const envelope = asRecord(response);
  const paging = asRecord(envelope.paging);
  if (envelope.results === null && units(paging.total) === 0) return { rows: [], paging };
  if (!Array.isArray(envelope.results)) throw new PromotionProviderError(null);
  return { rows: envelope.results as unknown[], paging };
}

export async function listCampaigns(seller: PromotionSeller) {
  const campaigns = new Map<string, Campaign>();
  let offset = 0;
  let partial = false;
  for (let page = 0; page < pageLimit; page += 1) {
    const { rows, paging } = resultRows(await seller.get(`/seller-promotions/users/${seller.sellerId}`, {
      app_version: appVersion, limit: pageSize, offset,
    }));
    const previousSize = campaigns.size;
    for (const row of rows) {
      const campaign = normalizeCampaign(row);
      if (!campaign) {
        partial = true;
        continue;
      }
      const key = JSON.stringify([campaign.type, campaign.promotionId]);
      if (campaigns.has(key)) partial = true;
      campaigns.set(key, campaign);
    }

    const total = units(paging.total);
    if (rows.length === 0) return { campaigns: [...campaigns.values()], partial: partial || (total !== null && offset < total) };
    const nextOffset = offset + rows.length;
    if (total !== null ? nextOffset >= total : rows.length < pageSize) return { campaigns: [...campaigns.values()], partial };
    if (campaigns.size === previousSize) break;
    offset = nextOffset;
  }
  return { campaigns: [...campaigns.values()], partial: true };
}

export async function requireCampaign(seller: PromotionSeller, identity: CampaignIdentity) {
  const { campaigns, partial } = await listCampaigns(seller);
  const selected = campaigns.find(campaign =>
    campaign.promotionId === identity.promotionId && campaign.type === identity.type);
  if (!selected) {
    throw new OperationError('ML_CAMPAIGN_NOT_FOUND', partial
      ? 'A campanha não foi localizada nas páginas consultadas do vendedor.'
      : 'A campanha não pertence às promoções disponíveis desta conta.', 404);
  }
  return selected;
}

function normalizeOffer(value: unknown, listing?: Listing): CampaignOffer | null {
  const row = asRecord(value);
  const itemId = asString(row.id) || asString(row.item_id);
  if (!itemId || !itemIdPattern.test(itemId)) return null;
  const stock = asRecord(row.stock);
  const suggestion = asRecord(row.suggested_discounted_price);
  return {
    itemId,
    offerId: providerId(row.offer_id),
    title: listing?.title || itemId,
    sku: listing?.sku ?? null,
    logistics: listing?.logistics ?? 'unknown',
    thumbnail: listing?.thumbnail ?? null,
    listingType: listing?.listingType ?? null,
    freeShipping: listing?.freeShipping ?? null,
    status: status(row.status),
    originalPrice: positive(row.original_price),
    price: positive(row.price),
    suggestedPrice: positive(row.suggested_discounted_price) || positive(suggestion.amount) || positive(row.suggested_price),
    minPrice: positive(row.min_discounted_price) || positive(row.min_price),
    maxPrice: positive(row.max_discounted_price) || positive(row.max_price),
    meliPercentage: asNumber(row.meli_percentage),
    sellerPercentage: asNumber(row.seller_percentage),
    stock: listing?.stock ?? null,
    minStock: units(stock.min) ?? units(row.min_stock),
    maxStock: units(stock.max) ?? units(row.max_stock),
    start: asString(row.start_date),
    end: asString(row.end_date) || asString(row.finish_date),
    boosted: row.boosted_offer === true,
    boostedPrice: positive(row.total_price_for_boosted_offer),
    flexible: row.suggestion_seller_amount != null || row.flex_min_seller_amount != null || row.ratio_meli != null,
    reservedStock: units(stock.amount) ?? units(row.stock),
    remainingStock: units(stock.remaining_stock),
    loyaltyPrice: positive(row.top_price) || positive(row.top_deal_price),
    listingStatus: listing?.status ?? null,
    referenceId: asString(row.ref_id),
  };
}

type ListingStatus = 'active' | 'paused';

export async function listCampaignOffers(
  seller: PromotionSeller,
  campaign: CampaignIdentity,
  cursor?: string,
  filters?: { itemId?: string; listingStatus?: ListingStatus; limit?: number },
) {
  const response = await seller.get(`/seller-promotions/promotions/${encodeURIComponent(campaign.promotionId)}/items`, {
    promotion_type: campaign.type, app_version: appVersion, limit: filters?.limit ?? pageSize, search_after: cursor,
    item_id: filters?.itemId, status_item: filters?.listingStatus,
  });
  const { rows, paging } = resultRows(response);
  return { rows, cursor: asString(paging.searchAfter) || asString(paging.search_after), total: units(paging.total) };
}

function listingSku(row: Record<string, unknown>) {
  const codes = new Set<string>();
  for (const part of [row, ...(Array.isArray(row.variations) ? row.variations.map(asRecord) : [])]) {
    const values = [asString(part.seller_custom_field)];
    for (const value of Array.isArray(part.attributes) ? part.attributes : []) {
      const attribute = asRecord(value);
      if (attribute.id === 'SELLER_SKU') values.push(asString(attribute.value_name));
    }
    if (part !== row && !values.some(Boolean)) return null;
    for (const code of values) if (code) codes.add(code);
  }
  const [sku] = codes;
  return codes.size === 1 && sku.length <= 100 && !sku.includes('\0') ? sku : null;
}

function normalizeThumbnail(value: unknown) {
  const raw = asString(value);
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
    (url.hostname !== 'mlstatic.com' && !url.hostname.endsWith('.mlstatic.com'))) return null;
  url.protocol = 'https:';
  url.search = '';
  url.hash = '';
  return url.href;
}

function normalizeListing(value: unknown, seller: PromotionSeller): Listing | null {
  const row = asRecord(value);
  const id = asString(row.id);
  if (!id || !itemIdPattern.test(id) || String(row.seller_id) !== seller.sellerId || row.currency_id !== 'BRL') return null;
  const logistic = asString(asRecord(row.shipping).logistic_type);
  const listingTypeId = asString(row.listing_type_id);
  const freeShipping = asRecord(row.shipping).free_shipping;
  return {
    itemId: id,
    title: asString(row.title) || asString(row.family_name) || id,
    sku: listingSku(row),
    logistics: logistic === 'fulfillment' ? 'full' :
      ['cross_docking', 'self_service', 'drop_off', 'xd_drop_off'].includes(logistic ?? '') ? 'local' : 'unknown',
    stock: units(row.available_quantity),
    status: asString(row.status),
    currency: asString(row.currency_id),
    thumbnail: normalizeThumbnail(row.secure_thumbnail) ?? normalizeThumbnail(row.thumbnail),
    listingType: listingTypeId && Object.hasOwn(LISTING_TYPE_MAP, listingTypeId) ? LISTING_TYPE_MAP[listingTypeId] : null,
    categoryId: asString(row.category_id), listingTypeId, condition: asString(row.condition),
    shippingMode: asString(asRecord(row.shipping).mode), logisticType: logistic,
    freeShipping: typeof freeShipping === 'boolean' ? freeShipping : null,
  };
}

const listingAttributes = [
  'id', 'seller_id', 'title', 'family_name', 'seller_custom_field', 'attributes', 'variations',
  'available_quantity', 'status', 'currency_id', 'category_id', 'condition', 'secure_thumbnail', 'thumbnail', 'listing_type_id', 'shipping',
].join(',');
const cachedListings = new Map<string, { listing: Listing; expires: number }>();
const bulkDenied = new Map<string, number>();

function rememberListing(seller: PromotionSeller, listing: Listing) {
  if (cachedListings.size >= 500) {
    const oldest = cachedListings.keys().next().value;
    if (oldest) cachedListings.delete(oldest);
  }
  cachedListings.set(`${seller.sellerId}/${listing.itemId}`, { listing, expires: Date.now() + 45_000 });
}

export async function enrichCampaignOffers(seller: PromotionSeller, rows: unknown[]) {
  const ids = [...new Set(rows.flatMap(row => normalizeOffer(row)?.itemId || []))];
  const listings = new Map<string, Listing>();
  const warning = 'Alguns anúncios ficaram sem título, SKU ou estoque porque o Mercado Livre não retornou os dados da conta.';
  for (const id of ids) {
    const cached = cachedListings.get(`${seller.sellerId}/${id}`);
    if (cached && cached.expires > Date.now()) listings.set(id, cached.listing);
  }
  const cacheListing = (listing: Listing) => {
    listings.set(listing.itemId, listing);
    rememberListing(seller, listing);
  };
  const uncached = ids.filter(id => !listings.has(id));
  if ((bulkDenied.get(seller.sellerId) ?? 0) <= Date.now()) {
    const batches = Array.from({ length: Math.ceil(uncached.length / 20) }, (_, i) => uncached.slice(i * 20, i * 20 + 20));
    const results = await Promise.allSettled(
      batches.map(batch => seller.get('/items', { ids: batch.join(','), attributes: listingAttributes }, 4_000)),
    );
    for (const result of results) {
      if (result.status === 'rejected' && result.reason instanceof PromotionProviderError && result.reason.status === 403) {
        if (bulkDenied.size >= 100) bulkDenied.clear();
        bulkDenied.set(seller.sellerId, Date.now() + 60_000);
      }
      if (result.status !== 'fulfilled' || !Array.isArray(result.value)) continue;
      for (const entry of result.value) {
        const response = asRecord(entry);
        const listing = asNumber(response.code) === 200 && normalizeListing(response.body, seller);
        if (listing && ids.includes(listing.itemId)) cacheListing(listing);
      }
    }
  }
  const missing = uncached.filter(id => !listings.has(id));
  const deadline = Date.now() + 12_000;
  let throttled = false;
  for (let offset = 0; offset < missing.length && Date.now() < deadline && !throttled; offset += 8) {
    const timeout = Math.max(1, Math.min(3_000, deadline - Date.now()));
    const results = await Promise.allSettled(
      missing.slice(offset, offset + 8).map(async id => {
        const listing = normalizeListing(await seller.get(`/items/${id}`, { attributes: listingAttributes }, timeout), seller);
        return listing?.itemId === id ? listing : null;
      }),
    );
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value) cacheListing(result.value);
      if (result.status === 'rejected' && result.reason instanceof PromotionProviderError && result.reason.status === 429) {
        throttled = true;
      }
    }
  }
  const offers = rows.flatMap(row => {
    const id = asString(asRecord(row).id) || asString(asRecord(row).item_id);
    const offer = normalizeOffer(row, id ? listings.get(id) : undefined);
    return offer ? [offer] : [];
  });
  const warnings = listings.size !== ids.length ? [warning] : [];
  if (offers.length !== rows.length) warnings.push('O Mercado Livre retornou registros sem identificação de anúncio válida.');
  return { offers, warnings };
}

export async function listingForQuote(seller: PromotionSeller, itemId: string) {
  const cached = cachedListings.get(`${seller.sellerId}/${itemId}`);
  if (cached && cached.expires > Date.now()) return cached.listing;
  const listing = await requirePromotionListing(seller, itemId);
  rememberListing(seller, listing);
  return listing;
}

export async function requirePromotionListing(seller: PromotionSeller, itemId: string) {
  const listing = normalizeListing(await seller.get(`/items/${itemId}`, { attributes: listingAttributes }), seller);
  if (!listing || listing.itemId !== itemId || listing.currency !== 'BRL') {
    throw new OperationError('ML_ITEM_MISMATCH', 'O anúncio em reais não foi confirmado nesta conta do Mercado Livre.', 409);
  }
  return listing;
}

export async function findCampaignOffers(seller: PromotionSeller, campaign: CampaignIdentity, listing: Listing) {
  const offers: CampaignOffer[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < pageLimit; page += 1) {
    const result = await listCampaignOffers(seller, campaign, cursor, {
      itemId: listing.itemId,
      listingStatus: listing.status === 'paused' ? 'paused' : 'active',
    });
    for (const row of result.rows) {
      const offer = normalizeOffer(row, listing);
      if (!offer) throw new PromotionProviderError(null);
      if (offer.itemId === listing.itemId) offers.push(offer);
    }
    if (!result.cursor) return offers;
    if (seen.has(result.cursor)) break;
    seen.add(result.cursor);
    cursor = result.cursor;
  }
  throw new OperationError('ML_OFFERS_PARTIAL', 'Não foi possível conferir todas as ofertas deste anúncio.', 409);
}

export async function verifyLightningTarget(seller: PromotionSeller, input: PreviewInput, offer: CampaignOffer) {
  const { rows } = resultRows(await seller.get(`/seller-promotions/items/${input.itemId}`, { app_version: appVersion }));
  const offers = rows.map(asRecord).filter(row => row.type === 'LIGHTNING' &&
    ['candidate', 'pending', 'programmed', 'started', 'active'].includes(status(row.status)));
  if (offers.length !== 1 || offers[0].id !== input.promotionId || !offer.referenceId ||
      offers[0].ref_id !== offer.referenceId || status(offers[0].status) !== offer.status) {
    throw new OperationError('ML_OFFER_AMBIGUOUS', 'Não foi possível confirmar a oferta relâmpago exata deste anúncio.', 409);
  }
}

const removedStatuses = ['candidate', 'finished', 'inactive', 'deleted', 'cancelled', 'canceled'];

export function isRemovalState(offerStatus: string) {
  return removedStatuses.includes(offerStatus);
}

export async function corroborateRemoval(seller: PromotionSeller, input: PreviewInput, referenceId: string | null) {
  const { rows } = resultRows(await seller.get(`/seller-promotions/items/${input.itemId}`, { app_version: appVersion }));
  const records = rows.map(asRecord);
  if (records.some(row => !asString(row.type) || !(asString(row.id) || asString(row.promotion_id)))) return false;
  return records.filter(row => row.type === input.type && (row.id ?? row.promotion_id) === input.promotionId).every(row => {
    if (isRemovalState(status(row.status))) return true;
    if (input.type === 'LIGHTNING') return false;
    if (input.offerId && row.offer_id) return row.offer_id !== input.offerId && row.ref_id !== referenceId;
    return false;
  });
}

export function changeCampaignOffer(seller: PromotionSeller, input: PreviewInput) {
  const { itemId, type, promotionId, offerId, operation, stock, price } = input;
  const path = `/seller-promotions/items/${itemId}`;
  const promotion: Record<string, string> = type === 'LIGHTNING' ? {} : { promotion_id: promotionId };
  if (operation === 'remove') {
    return seller.mutate(path, {
      method: 'DELETE',
      query: { app_version: appVersion, ...promotion, promotion_type: type, ...(type !== 'DEAL' && type !== 'LIGHTNING' && offerId ? { offer_id: offerId } : {}) },
    });
  }
  return seller.mutate(path, {
    method: operation === 'join' ? 'POST' : 'PUT',
    query: { app_version: appVersion },
    body: {
      ...promotion, promotion_type: type,
      ...(type !== 'DEAL' && type !== 'LIGHTNING' && offerId ? { offer_id: offerId } : {}),
      ...(price !== undefined ? { deal_price: price } : {}),
      ...(stock !== undefined ? { stock } : {}),
    },
  });
}
