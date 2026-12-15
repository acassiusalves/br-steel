import { z } from 'zod';
import type { PromotionPayout } from './promotion-payout';
import type { SupplyPage, SupplySnapshot } from './promotion-supply';

export const PROMOTIONS_PAGE = '/promocoes-mercado-livre';
const accountId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const campaign = { accountId, promotionId: id, type: z.string().regex(/^[A-Z0-9_]{1,60}$/) };
const money = z.number().positive().max(99_999_999).multipleOf(0.01);
const comparisonTarget = z.object({ ...campaign, cursor: z.string().min(1).max(4096).optional() }).strict();
export const promotionsSchemas = {
  accounts: z.object({ action: z.literal('accounts') }).strict(),
  campaigns: z.object({ action: z.literal('campaigns'), accountId }).strict(),
  items: z.object({ action: z.literal('items'), ...campaign, cursor: z.string().min(1).max(4096).optional() }).strict(),
  quotes: z.object({
    action: z.literal('quotes'), accountId,
    items: z.array(z.object({ itemId: z.string().regex(/^MLB[0-9]{5,20}$/), price: money }).strict()).min(1).max(5),
  }).strict(),
  compare: z.object({
    action: z.literal('compare'), campaigns: z.array(comparisonTarget).min(1).max(2),
    reserveDays: z.number().int().min(1).max(365).optional(),
    excessDays: z.number().int().min(1).max(365).optional(), project: z.boolean().optional(),
  }).strict(),
  preview: z.object({
    action: z.literal('preview'), ...campaign, itemId: z.string().regex(/^MLB[0-9]{5,20}$/),
    offerId: id.optional(), operation: z.enum(['join', 'update', 'remove']),
    price: money.optional(), stock: z.number().int().positive().max(999999).optional(),
    unitCost: money.optional(), simulationOnly: z.boolean().optional(),
  }).strict(),
  status: z.object({ action: z.literal('status'), reference: z.string().uuid() }).strict(),
  confirm: z.object({
    action: z.literal('confirm'), token: z.string().min(20).max(16384),
    confirmation: z.string().min(5).max(256),
  }).strict(),
};
export const promotionsSchema = z.discriminatedUnion('action', [
  promotionsSchemas.accounts, promotionsSchemas.campaigns, promotionsSchemas.items, promotionsSchemas.compare,
  promotionsSchemas.quotes, promotionsSchemas.preview, promotionsSchemas.confirm, promotionsSchemas.status,
]);
export type PromotionsInput = z.infer<typeof promotionsSchema>;
export type PreviewInput = z.infer<typeof promotionsSchemas.preview>;
export type PromotionOperation = PreviewInput['operation'];
export type PromotionAccount = { accountId: string; name: string; connected: boolean };
export type Campaign = {
  promotionId: string; type: string; name: string; status: string;
  start: string | null; end: string | null; deadline: string | null;
  meliPercentage?: number | null; sellerPercentage?: number | null;
};
export type Opportunity = {
  /** Somente o produto. Não substitui o custo total da oferta. */
  blingProductCost?: number;
  /** Ausente durante a consulta e nulo quando não há cotação completa. */
  payout?: PromotionPayout | null;
  logistics?: 'local' | 'full' | 'unknown';
  itemId: string; offerId: string | null; title: string; sku: string | null; status: string;
  originalPrice: number | null; price: number | null; suggestedPrice: number | null;
  minPrice: number | null; maxPrice: number | null;
  meliPercentage: number | null; sellerPercentage: number | null;
  meliFromCampaign?: boolean; sellerFromCampaign?: boolean;
  stock: number | null; minStock: number | null; maxStock: number | null;
  start: string | null; end: string | null;
  actions: PromotionOperation[]; blockedReason: string | null;
  listingStatus?: string | null; reservedStock?: number | null;
  thumbnail?: string | null; listingType?: string | null; freeShipping?: boolean | null;
  remainingStock?: number | null;
  boosted?: boolean; boostedPrice?: number | null;
};
export type PromotionPreview = {
  action: 'preview'; reference: string; input: PreviewInput; campaign: Campaign; item: Opportunity;
  finalPrice: number | null; expiresAt: string; token: string | null;
  confirmation: string; warnings: string[];
};
export type PromotionsResult =
  | { action: 'accounts'; accounts: PromotionAccount[]; canWrite: boolean; canCheckStatus: boolean;
      canAnalyze: boolean; canReadProduction: boolean }
  | { action: 'compare'; pages: SupplyPage[]; supply: SupplySnapshot }
  | { action: 'campaigns'; campaigns: Campaign[]; partial: boolean }
  | { action: 'items'; partial: boolean; campaign: Campaign; items: Opportunity[]; nextCursor: string | null; total: number | null; warnings: string[] }
  | { action: 'quotes'; quotes: (PromotionPayout | null)[] }
  | PromotionPreview
  | { action: 'status'; outcome: 'verified' | 'pending' | 'rejected'; message: string; reference: string }
  | { action: 'confirm'; outcome: 'verified' | 'pending' | 'rejected'; message: string; reference: string };

const typeNames: Record<string, string> = {
  DEAL: 'Campanha tradicional', SMART: 'Cofinanciada automática', SMART_LIGHTNING: 'Relâmpago cofinanciada',
  PRICE_MATCHING: 'Preços competitivos', PRICE_MATCHING_MELI_ALL: 'Desconto integral do Mercado Livre',
  UNHEALTHY_STOCK: 'Liquidação de estoque Full', DOD: 'Oferta do dia', LIGHTNING: 'Oferta relâmpago',
  PRE_NEGOTIATED: 'Pré-acordada', MARKETPLACE_CAMPAIGN: 'Cofinanciada', VOLUME: 'Desconto por quantidade',
  SELLER_CAMPAIGN: 'Campanha do vendedor', SELLER_COUPON_CAMPAIGN: 'Cupom do vendedor',
  PRICE_DISCOUNT: 'Desconto individual',
};
export const promotionTypeLabel = (type: string) => typeNames[type] ?? type;
export const requiresPrice = (type: string) => ['DEAL', 'LIGHTNING', 'DOD', 'SELLER_CAMPAIGN'].includes(type);
export const requiresStock = (type: string) => ['LIGHTNING', 'SMART_LIGHTNING'].includes(type);

/** Instantes sem fuso da central brasileira usam o horário civil de São Paulo. */
export function mlTime(value: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Date.parse(value + 'T00:00:00-03:00');
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) {
    return Date.parse(value.replace(' ', 'T') + '-03:00');
  }
  return Date.parse(value);
}

const percent = (ratio: number) => Math.round(ratio * 10000) / 100;
export function pricing(item: Opportunity, price?: number | null, unitCost?: number | null) {
  // Em uma oferta criada usamos o preço vigente. A sugestão de preço flexível
  // não substitui o preço acordado nas campanhas de aceite.
  const value = price === undefined
    ? (item.status === 'candidate' ? item.suggestedPrice ?? item.price : item.price ?? item.suggestedPrice)
    : price;
  const cents = value && Number.isFinite(value) && value > 0 ? Math.round(value * 100) : 0;
  const original = Math.round((item.originalPrice ?? 0) * 100);
  const cost = unitCost && unitCost > 0 && Number.isFinite(unitCost) ? Math.round(unitCost * 100) : 0;
  return {
    price: cents ? cents / 100 : null,
    discount: cents && original > 0 ? percent((original - cents) / original) : null,
    contribution: cents && cost ? (cents - cost) / 100 : null,
    margin: cents && cost ? percent((cents - cost) / cents) : null,
  };
}

/** Prioridade para revisão. Não estima conversão ou lucro e não concede elegibilidade. */
export function rankOpportunity(item: Opportunity, campaign: Campaign, now = Date.now()) {
  const reasons: string[] = [];
  const { price, discount } = pricing(item);
  const deadline = Math.min(...[campaign.deadline, campaign.end, item.end]
    .map(date => date ? mlTime(date) : NaN).filter(Number.isFinite));
  if (item.status !== 'candidate') return { score: 0, reasons: ['Participação já registrada ou indisponível'] };
  if (deadline <= now) return { score: 0, reasons: ['Prazo encerrado'] };
  if (!item.actions.includes('join')) return { score: 0, reasons: [item.blockedReason || 'Adesão indisponível'] };
  if (item.stock === null || item.stock < Math.max(1, item.minStock ?? 1)) {
    return { score: 0, reasons: [item.stock === null ? 'Estoque a confirmar' : 'Estoque insuficiente'] };
  }
  if (!price || discount === null || discount <= 0 ||
      (item.minPrice !== null && price < item.minPrice) || (item.maxPrice !== null && price > item.maxPrice)) {
    return { score: 0, reasons: ['Revise o preço e os limites da campanha'] };
  }

  let score = 20;
  reasons.push('Estoque e preço compatíveis');
  // Usa o percentual que o ML atribui ao vendedor. Sem ele, presume o desconto inteiro.
  const burden = item.sellerPercentage ?? discount;
  score += Math.max(0, Math.round(40 * (1 - Math.max(0, burden) / 40)));
  reasons.push((item.sellerPercentage === null ? 'Desconto total' : 'Parcela do vendedor') +
    ' de ' + burden.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%');
  if (item.meliPercentage !== null && item.meliPercentage > 0) {
    score += Math.min(30, Math.round(item.meliPercentage * 3));
    reasons.push('Aporte do ML de ' + item.meliPercentage.toLocaleString('pt-BR') + '%');
  }
  if (deadline - now <= 72 * 3600000) {
    score += 10;
    reasons.push('Prazo termina em até 72 horas');
  }
  return { score, reasons };
}
