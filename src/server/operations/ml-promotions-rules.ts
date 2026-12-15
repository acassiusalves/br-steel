import 'server-only';

import { mlTime, requiresPrice, requiresStock, type Campaign, type Opportunity, type PreviewInput } from '@/lib/ml-promotions';
import { type CampaignOffer } from '@/server/integrations/ml-promotions';
import { OperationError } from './common';

const acceptedTypes = new Set(['DEAL', 'LIGHTNING', 'SMART', 'SMART_LIGHTNING', 'PRICE_MATCHING', 'UNHEALTHY_STOCK', 'PRE_NEGOTIATED']);
const requiredOfferId = new Set(['SMART', 'SMART_LIGHTNING', 'PRICE_MATCHING', 'UNHEALTHY_STOCK', 'PRE_NEGOTIATED']);
const closed = new Set(['finished', 'cancelled', 'canceled', 'inactive', 'closed', 'expired']);

export function participating(status: string) {
  return ['pending', 'programmed', 'started', 'active'].includes(status);
}

function scheduled(status: string) {
  return ['pending', 'programmed'].includes(status);
}

function expired(...dates: (string | null)[]) {
  return dates.some(date => date && mlTime(date) <= Date.now());
}

export function exposeOffer(campaign: Campaign, offer: CampaignOffer, siblings = [offer], status?: 'active' | 'paused'): Opportunity {
  const { flexible, loyaltyPrice, listingStatus, ...item } = offer;
  const currentListingStatus = status === 'paused' ? status : listingStatus;
  const actions: Opportunity['actions'] = [];
  let blockedReason: string | null = null;
  if (!acceptedTypes.has(campaign.type)) blockedReason = 'Tipo disponível para consulta.';
  else if (closed.has(campaign.status) || expired(campaign.end, offer.end)) blockedReason = 'Campanha ou oferta encerrada.';
  else if (!participating(campaign.status)) blockedReason = 'Situação da campanha a confirmar no Mercado Livre.';
  else if ([campaign.start, campaign.deadline, campaign.end, offer.start, offer.end].some(date => date && !Number.isFinite(mlTime(date)))) {
    blockedReason = 'Não foi possível validar as datas da oferta.';
  } else if (campaign.type === 'LIGHTNING' && !offer.referenceId) {
    blockedReason = 'O Mercado Livre não informou a referência da oferta relâmpago.';
  } else if (requiredOfferId.has(campaign.type) && !offer.offerId) blockedReason = 'Identificador da oferta indisponível.';
  else if (offer.offerId && siblings.filter(row => row.offerId === offer.offerId).length > 1) {
    blockedReason = 'O Mercado Livre retornou uma oferta ambígua.';
  } else if (!requiredOfferId.has(campaign.type) &&
      siblings.filter(row => row.status === 'candidate' || participating(row.status)).length > 1) {
    blockedReason = 'Mais de uma oferta elegível do anúncio. A API exige um alvo único para este tipo.';
  } else if (offer.status === 'candidate') {
    if (expired(campaign.deadline)) blockedReason = 'Prazo de adesão encerrado.';
    else if (currentListingStatus !== 'active') blockedReason = 'Confirme que o anúncio está ativo antes de aderir à campanha.';
    else if (offer.stock === null) blockedReason = 'Estoque do anúncio a confirmar.';
    else if (offer.stock < Math.max(1, offer.minStock ?? 1)) blockedReason = 'Estoque insuficiente para adesão.';
    else if (requiresStock(campaign.type) && (offer.minStock === null || offer.maxStock === null || offer.maxStock < offer.minStock)) {
      blockedReason = 'Intervalo de estoque promocional indisponível.';
    } else if (!requiresPrice(campaign.type) && offer.price === null) blockedReason = 'Preço acordado indisponível.';
    else actions.push('join');
  } else if (participating(offer.status)) {
    if (campaign.type === 'SMART_LIGHTNING' && offer.status !== 'pending') blockedReason = 'A retirada desta oferta exige situação pendente.';
    else if (requiresStock(campaign.type) && (!scheduled(offer.status) || !offer.start || expired(offer.start))) blockedReason = 'A retirada exige data confirmada e só é permitida antes do início da oferta relâmpago.';
    else actions.push('remove');
    if (campaign.type === 'DEAL' && currentListingStatus === 'active' && offer.price !== null && loyaltyPrice === null && !flexible) {
      actions.unshift('update');
    }
  } else {
    blockedReason = 'Situação sem operação disponível.';
  }
  return {
    itemId: item.itemId, offerId: item.offerId, title: item.title, sku: item.sku, logistics: item.logistics,
    thumbnail: item.thumbnail, listingType: item.listingType, freeShipping: item.freeShipping,
    status: item.status, listingStatus: currentListingStatus, originalPrice: item.originalPrice, price: item.price,
    suggestedPrice: requiresPrice(campaign.type) ? item.suggestedPrice : null,
    minPrice: item.minPrice, maxPrice: item.maxPrice,
    meliPercentage: item.meliPercentage ?? campaign.meliPercentage ?? null,
    sellerPercentage: item.sellerPercentage ?? campaign.sellerPercentage ?? null,
    meliFromCampaign: item.meliPercentage === null && campaign.meliPercentage != null,
    sellerFromCampaign: item.sellerPercentage === null && campaign.sellerPercentage != null,
    stock: item.stock, minStock: item.minStock, maxStock: item.maxStock,
    reservedStock: item.reservedStock, remainingStock: item.remainingStock,
    start: item.start, end: item.end, actions, blockedReason, boosted: item.boosted, boostedPrice: item.boostedPrice,
  };
}

export function validateIntent(campaign: Campaign, offer: CampaignOffer, item: Opportunity, input: PreviewInput) {
  if (!item.actions.includes(input.operation)) {
    throw new OperationError('ML_INELIGIBLE', item.blockedReason || 'Operação indisponível para esta oferta.', 409);
  }

  const setsPrice = input.operation !== 'remove' && requiresPrice(campaign.type);
  const setsStock = input.operation === 'join' && requiresStock(campaign.type);
  const { price, stock } = input;
  if ((!setsPrice && price !== undefined) || (!setsStock && stock !== undefined)) {
    throw new OperationError('ML_INVALID_TERMS', 'A operação não aceita preço ou estoque informados.', 422);
  }
  if (setsPrice && (price === undefined || (offer.minPrice !== null && price < offer.minPrice) ||
      (offer.maxPrice !== null && price > offer.maxPrice) || (offer.originalPrice !== null && price >= offer.originalPrice))) {
    throw new OperationError('ML_INVALID_PRICE', 'Informe um preço promocional dentro dos limites exibidos.', 422);
  }
  if (input.operation === 'update' && (offer.price === null || price === undefined || price === offer.price ||
      (!scheduled(offer.status) && price > offer.price))) {
    throw new OperationError('ML_INVALID_PRICE', 'Para atualizar uma oferta ativa, informe um preço menor que o vigente.', 422);
  }
  if (setsStock && (stock === undefined || offer.minStock === null || offer.maxStock === null ||
      offer.stock === null || stock < offer.minStock || stock > Math.min(offer.maxStock, offer.stock))) {
    throw new OperationError('ML_INVALID_STOCK', 'Informe o estoque dentro do intervalo da promoção e do saldo do anúncio.', 422);
  }
  return input.operation === 'remove' ? null : price ?? offer.price;
}

export function selectOffer(offers: CampaignOffer[], offerId?: string) {
  const matching = offers.filter(offer => offer.offerId === (offerId ?? null));
  if (matching.length !== 1) {
    throw new OperationError('ML_OFFER_NOT_FOUND', 'A oferta exata não foi localizada. Atualize a lista e revise a seleção.', 409);
  }
  return matching[0];
}

export function offerFingerprint(campaign: Campaign, offer: CampaignOffer) {
  return JSON.stringify([
    campaign.status, campaign.deadline, campaign.start, campaign.end, offer.status, offer.price, offer.loyaltyPrice,
    offer.originalPrice, offer.suggestedPrice, offer.minPrice, offer.maxPrice, offer.minStock, offer.maxStock,
    offer.meliPercentage, offer.sellerPercentage, offer.start, offer.end, offer.flexible, offer.reservedStock,
    offer.boosted, offer.boostedPrice, offer.referenceId, offer.sku, offer.title, offer.stock, offer.listingStatus,
    campaign.meliPercentage, campaign.sellerPercentage, offer.logistics,
  ]);
}
