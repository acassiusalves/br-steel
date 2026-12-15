import 'server-only';

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  PROMOTIONS_PAGE, promotionsSchema, promotionsSchemas,
  type PreviewInput, type PromotionPreview, type PromotionsInput, type PromotionsResult,
} from '@/lib/ml-promotions';
import { canQuotePayout } from '@/lib/promotion-payout';
import { quotePromotionPayout } from '@/server/integrations/ml-promotion-payout';
import { signServerPayload } from '@/lib/server-signature';
import type { AccessContext } from '@/server/access/types';
import {
  changeCampaignOffer, corroborateRemoval, enrichCampaignOffers, findCampaignOffers, isRemovalState, listCampaignOffers, listCampaigns,
  listingForQuote, requireCampaign, requirePromotionListing, verifyLightningTarget, type CampaignOffer,
} from '@/server/integrations/ml-promotions';
import {
  asRecord, asString, listPromotionAccounts, openPromotionSeller, PromotionProviderError, type PromotionSeller,
} from '@/server/integrations/ml-promotions-client';
import { OperationError, requireOperation } from './common';
import { readPromotionSupply } from '@/server/persistence/promotion-supply';
import { readPromotionProductCosts } from '@/server/persistence/promotion-supply-catalog';
import { promotionLedger, readPromotionAudit, type PromotionDispatch, type PromotionProviderEvidence } from './ml-promotions-ledger';
import { exposeOffer, offerFingerprint, participating, selectOffer, validateIntent } from './ml-promotions-rules';

const ttl = 4 * 60 * 1000;
const PreviewToken = z.object({
  reference: z.string().uuid(),
  actor: z.string(),
  sellerId: z.string(),
  expires: z.number().int(),
  fingerprint: z.string(),
  input: promotionsSchemas.preview,
});
const ItemsCursor = z.object({
  accountId: z.string(), sellerId: z.string(), promotionId: z.string(), type: z.string(),
  listingStatus: z.enum(['active', 'paused']), cursor: z.string().nullable(), expires: z.number().int(),
  activeTotal: z.number().int().nullable(),
  history: z.array(z.string()).max(100).optional(),
  received: z.number().nonnegative().optional(),
});
type PreviewToken = z.infer<typeof PreviewToken>;

function seal(purpose: string, value: unknown) {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return body + '.' + signServerPayload(`ml-promotions:${purpose}:${body}`);
}

function unseal<T>(purpose: string, token: string, schema: z.ZodType<T>) {
  try {
    const [body, signature, extra] = token.split('.');
    if (!body || !signature || extra !== undefined) return null;
    const actual = Buffer.from(signature);
    const expected = Buffer.from(signServerPayload(`ml-promotions:${purpose}:${body}`));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    return schema.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
}

function requireWrite(context: AccessContext) {
  requireOperation(context, 'promocoes:write', PROMOTIONS_PAGE);
  if (process.env.ML_PROMOTIONS_WRITES_ENABLED !== 'true') {
    throw new OperationError('WRITE_DISABLED', 'Alterações em promoções do Mercado Livre estão desabilitadas.', 403);
  }
}

function canWrite(context: AccessContext) {
  try { requireWrite(context); return true; } catch { return false; }
}

function actorKey(context: AccessContext) {
  const { userId, source, clientId } = context.actor;
  return JSON.stringify([userId, source, clientId ?? null]);
}

function confirmationText(value: Pick<PreviewToken, 'input' | 'reference'>) {
  const operation = { join: 'ADERIR', update: 'EDITAR', remove: 'RETIRAR' }[value.input.operation];
  return `CONFIRMAR ${operation} ${value.input.itemId} ${value.reference.slice(0, 8)}`;
}

async function inspectOffer(seller: PromotionSeller, input: PreviewInput, quote: boolean) {
  const [campaign, listing] = await Promise.all([
    requireCampaign(seller, input), requirePromotionListing(seller, input.itemId),
  ]);
  if (input.operation !== 'remove' && listing.status !== 'active') {
    throw new OperationError('ML_ITEM_INACTIVE', 'O anúncio precisa estar ativo no Mercado Livre.', 409);
  }
  const offers = await findCampaignOffers(seller, campaign, listing);
  const offer = selectOffer(offers, input.offerId);
  const item = exposeOffer(campaign, offer, offers);
  const finalPrice = validateIntent(campaign, offer, item, input);
  if (input.type === 'LIGHTNING') await verifyLightningTarget(seller, input, offer);
  const terms = offerFingerprint(campaign, offer);
  if (quote && finalPrice !== null) {
    item.payout = canQuotePayout(item, campaign) ? await quotePromotionPayout(seller, listing, finalPrice) : null;
  }
  return {
    campaign, listing, offers, offer, item, finalPrice,
    fingerprint: item.payout === undefined ? terms : JSON.stringify([terms, item.payout]),
  };
}

async function preview(context: AccessContext, input: PreviewInput): Promise<PromotionPreview> {
  const seller = await openPromotionSeller(input.accountId);
  const { campaign, item, finalPrice, fingerprint } = await inspectOffer(seller, input, context.actor.source === 'web');
  const expires = Date.now() + ttl;
  const details: PreviewToken = { reference: randomUUID(), actor: actorKey(context), sellerId: seller.sellerId, expires, fingerprint, input };
  const enabled = !input.simulationOnly && canWrite(context);
  const warnings: string[] = enabled ? [] : ['Prévia de simulação. A confirmação de alterações está indisponível para este acesso.'];
  if (input.operation === 'remove' && ['UNHEALTHY_STOCK', 'PRE_NEGOTIATED'].includes(campaign.type)) {
    warnings.push('Ao retirar esta oferta, o anúncio deixa de ser candidato a esta promoção.');
  }
  if (item.boosted) warnings.push('O preço exibido ao comprador pode incluir o desconto adicional aplicado pelo Mercado Livre.');
  if (context.actor.source === 'mcp' && input.unitCost !== undefined) warnings.push('A estimativa usa o custo total informado. Inclua nele frete, tarifas e impostos.');
  return {
    action: 'preview', input, campaign, item, finalPrice, warnings, reference: details.reference,
    expiresAt: new Date(expires).toISOString(), token: enabled ? seal('preview', details) : null,
    confirmation: enabled ? confirmationText(details) : '',
  };
}

function verifyChange(input: PreviewInput, dispatch: PromotionDispatch, after: CampaignOffer[], evidence?: PromotionProviderEvidence) {
  const keyed = !['DEAL', 'LIGHTNING'].includes(input.type);
  if (input.operation === 'remove') {
    return after.filter(offer => !keyed || !offer.offerId || offer.offerId === input.offerId)
      .every(offer => isRemovalState(offer.status));
  }

  const live = after.filter(offer => participating(offer.status));
  // Em SMART o identificador de candidato é substituído pelo identificador efetivo depois do POST.
  const confirmedId = evidence?.offerId;
  const matches = live.filter(offer => !keyed ||
    (confirmedId && offer.offerId === confirmedId && !dispatch.priorOfferIds.includes(confirmedId)));
  return matches.length === 1 && dispatch.finalPrice !== null && matches[0].price === dispatch.finalPrice
    && (input.stock === undefined || matches[0].reservedStock === input.stock);
}

function providerRejected(evidence: PromotionProviderEvidence | undefined) {
  const status = evidence?.status;
  return status != null && status >= 400 && status < 500 && status !== 408;
}

async function checkChange(
  seller: PromotionSeller, input: PreviewInput, dispatch: PromotionDispatch, evidence?: PromotionProviderEvidence,
) {
  if (evidence?.status === 408) return false;
  if (input.operation === 'remove' && (evidence?.status == null || evidence.status < 200 || evidence.status >= 300)) return false;
  try {
    const listing = await requirePromotionListing(seller, input.itemId);
    const after = await findCampaignOffers(seller, input, listing);
    if (!verifyChange(input, dispatch, after, evidence)) return false;
    return input.operation !== 'remove' || await corroborateRemoval(seller, input, dispatch.referenceId);
  } catch {
    return false;
  }
}

async function confirm(context: AccessContext, token: string, confirmation: string) {
  requireWrite(context);
  const details = unseal('preview', token, PreviewToken);
  if (!details || details.input.simulationOnly || details.actor !== actorKey(context) || details.expires <= Date.now()) {
    throw new OperationError('ML_PREVIEW_INVALID', 'A prévia expirou ou não pertence a este acesso. Gere uma nova.', 409);
  }
  if (confirmation !== confirmationText(details)) {
    throw new OperationError('ML_CONFIRMATION_MISMATCH', context.actor.source === 'web'
      ? 'A confirmação não corresponde à oferta. Atualize as condições.'
      : 'Digite a confirmação exatamente como aparece na prévia.', 422);
  }

  const { input, reference, sellerId } = details;
  const seller = await openPromotionSeller(input.accountId);
  if (seller.sellerId !== sellerId) throw new OperationError('ML_ACCOUNT_MISMATCH', 'A conta autenticada mudou desde a prévia.', 409);
  const ledger = promotionLedger(context.actor, sellerId, input, reference);
  const previous = await ledger.begin();
  if (previous) return previous;

  let dispatch: PromotionDispatch;
  try {
    const current = await inspectOffer(seller, input, context.actor.source === 'web');
    if (current.fingerprint !== details.fingerprint || details.expires <= Date.now()) {
      throw new OperationError('ML_OFFER_CHANGED', 'A oferta mudou ou a prévia expirou. Gere uma nova prévia.', 409);
    }
    // A consulta ao provedor pode demorar. Verificar novamente a sessão ou concessão antes de enviar.
    const fresh = await context.refreshForWrite?.();
    if (!fresh || actorKey(fresh) !== details.actor) {
      throw new OperationError('FORBIDDEN', 'Não foi possível reconfirmar o acesso à promoção.', 403);
    }
    requireWrite(fresh);
    if (details.expires <= Date.now()) {
      throw new OperationError('ML_PREVIEW_INVALID', 'A prévia expirou durante a verificação. Gere uma nova prévia.', 409);
    }
    dispatch = {
      priorOfferIds: current.offers.filter(offer => participating(offer.status)).map(offer => offer.offerId),
      finalPrice: current.finalPrice, referenceId: current.offer.referenceId,
    };
    await ledger.dispatched(dispatch);
  } catch (error) {
    const message = error instanceof OperationError ? error.message : 'A conferência da oferta falhou antes do envio.';
    return ledger.finish('rejected', message);
  }

  let evidence: PromotionProviderEvidence;
  try {
    const response = await changeCampaignOffer(seller, input);
    evidence = { status: response.status, offerId: asString(asRecord(response.body).offer_id) };
  } catch (error) {
    evidence = { status: error instanceof PromotionProviderError ? error.status : null, offerId: null };
  }

  await ledger.received(evidence);
  if (providerRejected(evidence)) {
    return ledger.finish('rejected', `O Mercado Livre rejeitou a operação (HTTP ${evidence.status}). Revise a oferta antes de continuar.`);
  }
  if (await checkChange(seller, input, dispatch, evidence)) {
    return ledger.finish('verified', 'Alteração conferida na oferta do Mercado Livre.');
  }
  return ledger.finish('pending', 'O estado da oferta ainda não pôde ser confirmado. Confira o histórico pela referência antes de uma nova operação.');
}

async function operationStatus(context: AccessContext, reference: string): Promise<PromotionsResult> {
  if (context.actor.role !== 'Administrador') throw new OperationError('FORBIDDEN', 'Sem permissão para esta operação.', 403);
  if (context.actor.source === 'mcp') requireWrite(context);
  const audit = await readPromotionAudit(context.actor, reference);
  const { input, sellerId, dispatch, provider } = audit;
  if (audit.current.outcome !== 'pending' || audit.running || !input || !sellerId) {
    return { ...audit.current, action: 'status' };
  }
  const ledger = promotionLedger(context.actor, sellerId, input, reference);
  if (audit.expiredPreflight) {
    const result = await ledger.cancelExpiredPreflight();
    return { ...result, action: 'status' };
  }
  if (!dispatch) return { ...audit.current, action: 'status' };
  if (providerRejected(provider)) {
    const result = await ledger.finish('rejected', `O Mercado Livre rejeitou a operação (HTTP ${provider?.status}).`);
    return { ...result, action: 'status' };
  }
  const seller = await openPromotionSeller(input.accountId);
  if (seller.sellerId !== sellerId) {
    throw new OperationError('ML_ACCOUNT_MISMATCH', 'A conta autenticada mudou desde a operação.', 409);
  }
  if (await checkChange(seller, input, dispatch, provider)) {
    const result = await ledger.finish('verified', 'Alteração conferida na oferta do Mercado Livre.');
    return { ...result, action: 'status' };
  }
  return { ...audit.current, action: 'status' };
}

async function items(seller: PromotionSeller, input: Extract<PromotionsInput, { action: 'items' }>, compare = false):
Promise<Extract<PromotionsResult, {action:'items'}>> {
  const purpose = compare ? 'compare' : 'items';
  const state = input.cursor ? unseal(purpose, input.cursor, ItemsCursor) : null;
  if (input.cursor && (!state || state.expires <= Date.now() || state.accountId !== input.accountId ||
      state.sellerId !== seller.sellerId || state.promotionId !== input.promotionId || state.type !== input.type)) {
    throw new OperationError('ML_CURSOR_INVALID', 'A página de ofertas expirou. Atualize a campanha para recomeçar.', 409);
  }
  const listingStatus = state?.listingStatus ?? 'active';
  const campaign = await requireCampaign(seller, input);
  const upstream = await listCampaignOffers(seller, campaign, state?.cursor ?? undefined, { listingStatus, limit: compare ? 20 : undefined });
  const { offers, warnings } = await enrichCampaignOffers(seller, upstream.rows);
  const siblings = new Map<string, CampaignOffer[]>();
  for (const offer of offers) {
    const group = siblings.get(offer.itemId) ?? [];
    group.push(offer);
    siblings.set(offer.itemId, group);
  }
  const history = state?.history ?? [];
  const digest = upstream.cursor ? createHash('sha256').update(upstream.cursor).digest('base64url').slice(0, 16) : null;
  const repeats = digest !== null && (upstream.cursor === state?.cursor || history.includes(digest));
  if (repeats) warnings.push('O Mercado Livre repetiu o cursor. Atualize a campanha para consultar as ofertas seguintes.');
  const capped = !!digest && history.length >= 100;
  if (capped) warnings.push('Consulta parcial. A campanha atingiu o limite de páginas.');
  const received = (state?.received ?? 0) + upstream.rows.length;
  const more = !capped && !repeats && (upstream.cursor || (!compare && listingStatus === 'active'));
  const activeTotal = listingStatus === 'active' ? upstream.total ?? state?.activeTotal ?? null : state?.activeTotal ?? null;
  const incomplete = compare && !more && activeTotal !== null && received < activeTotal;
  if (incomplete) warnings.push('O Mercado Livre encerrou a consulta antes do total informado.');
  const token = more ? seal(purpose, {
    accountId: input.accountId, sellerId: seller.sellerId, promotionId: input.promotionId, type: input.type,
    listingStatus: upstream.cursor ? listingStatus : 'paused', cursor: upstream.cursor, expires: Date.now() + ttl, activeTotal,
    history: digest ? [...history, digest] : [], received: digest ? received : 0,
  }) : null;
  const nextCursor = token && token.length <= 4096 ? token : null;
  if (token && !nextCursor) warnings.push('A referência da próxima página excedeu o limite. Consulta parcial.');
  const total = compare ? activeTotal :
    listingStatus === 'paused' && activeTotal !== null && upstream.total !== null ? activeTotal + upstream.total : null;
  return {
    action: 'items', campaign, items: offers.map(offer => exposeOffer(campaign, offer, siblings.get(offer.itemId), listingStatus)),
    nextCursor, total, warnings, partial: repeats || capped || incomplete || token !== nextCursor || offers.length !== upstream.rows.length,
  };
}

export function requireSupplyAccess(context: AccessContext) {
  requireOperation(context, 'promocoes:read', PROMOTIONS_PAGE);
  requireOperation(context, 'estoque:read', '/estoque');
  requireOperation(context, 'vendas:read', '/vendas');
}

function supplyAccess(context: AccessContext) {
  try { requireSupplyAccess(context); }
  catch { return { canAnalyze: false, canReadProduction: false }; }
  try { requireOperation(context, 'producao:read', '/producao/ops'); }
  catch { return { canAnalyze: true, canReadProduction: false }; }
  return { canAnalyze: true, canReadProduction: true };
}

async function compareOffers(context: AccessContext, input: Extract<PromotionsInput, { action: 'compare' }>): Promise<PromotionsResult> {
  requireSupplyAccess(context);
  const { canReadProduction } = supplyAccess(context);
  if (input.project && !canReadProduction) throw new OperationError('FORBIDDEN', 'Sem acesso à projeção das ordens de produção.', 403);
  const sellers = new Map<string, Promise<PromotionSeller>>();
  const pages = await Promise.all(input.campaigns.map(async target => {
    const seller = sellers.get(target.accountId) ?? openPromotionSeller(target.accountId);
    sellers.set(target.accountId, seller);
    const page = await items(await seller, { action: 'items', ...target }, true);
    return { accountId: target.accountId, campaign: page.campaign, items: page.items,
      total: page.total, nextCursor: page.nextCursor, partial: page.partial, warnings: page.warnings };
  }));
  // Somente SKUs que o ML devolveu para o vendedor. Não aceitar vínculos ou saldos vindos do cliente.
  const skus = new Set(pages.flatMap(page => page.items.flatMap(item => item.sku && item.logistics === 'local' ? [item.sku] : [])));
  const supply = await readPromotionSupply([...skus], canReadProduction);
  return { action: 'compare', pages, supply };
}

export async function mlPromotions(context: AccessContext, raw: PromotionsInput): Promise<PromotionsResult> {
  requireOperation(context, 'promocoes:read', PROMOTIONS_PAGE);
  const input = promotionsSchema.parse(raw);
  try {
    if (input.action === 'accounts') {
      const enabled = canWrite(context);
      return {
        action: 'accounts', accounts: await listPromotionAccounts(), canWrite: enabled, ...supplyAccess(context),
        canCheckStatus: context.actor.role === 'Administrador' && (context.actor.source === 'web' || enabled),
      };
    }
    if (input.action === 'quotes') {
      if (context.actor.source !== 'web') throw new OperationError('FORBIDDEN', 'Consulta disponível na Central de promoções.', 403);
      const seller = await openPromotionSeller(input.accountId);
      // Não aceitar categoria, tipo de anúncio ou logística informados pelo navegador.
      const quotes = await Promise.all(input.items.map(async ({ itemId, price }) => {
        const listing = await listingForQuote(seller, itemId).catch(() => null);
        return listing ? quotePromotionPayout(seller, listing, price) : null;
      }));
      return { action: 'quotes', quotes };
    }
    if (input.action === 'compare') return await compareOffers(context, input);
    if (input.action === 'preview') return await preview(context, input);
    if (input.action === 'confirm') return await confirm(context, input.token, input.confirmation);
    if (input.action === 'status') return await operationStatus(context, input.reference);
    const seller = await openPromotionSeller(input.accountId);
    if (input.action === 'campaigns') return { action: 'campaigns', ...await listCampaigns(seller) };
    const page = await items(seller, input);
    if (context.actor.source === 'mcp' && page.items.some(item => item.listingStatus === 'paused')) {
      page.warnings.push('Esta página contém anúncios pausados.');
    }
    // O custo interno é restrito à gestão web. Só consultamos códigos retornados para este vendedor.
    if (context.actor.source === 'web' && context.actor.role === 'Administrador') {
      const costs = await readPromotionProductCosts(page.items.flatMap(item => item.sku ? [item.sku] : [])).catch(() => null);
      if (!costs) page.warnings.push('Não foi possível consultar os custos do Bling. Informe o custo manualmente ou atualize a lista.');
      else for (const item of page.items) {
        const cost = item.sku && costs.get(item.sku);
        if (cost) item.blingProductCost = cost;
      }
    }
    return page;
  } catch (error) {
    if (!(error instanceof PromotionProviderError)) throw error;
    if (error.status === 401) throw new OperationError('ML_ACCOUNT_DISCONNECTED', 'A sessão do Mercado Livre expirou. Reconecte esta conta.', 409);
    if (error.status === 403) throw new OperationError('ML_PROVIDER_FORBIDDEN', 'O Mercado Livre recusou o acesso a promoções para esta conta.', 403);
    if (error.status === 429) throw new OperationError('ML_PROVIDER_RATE_LIMIT', 'O Mercado Livre limitou as consultas. Tente novamente em instantes.', 429);
    throw new OperationError('ML_PROVIDER_UNAVAILABLE', 'O Mercado Livre não retornou os dados da promoção.', 502);
  }
}
