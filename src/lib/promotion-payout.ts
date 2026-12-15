import { pricing, type Campaign, type Opportunity } from './ml-promotions';

/** Cotação por unidade para um anúncio em uma conta e preço específicos, em reais. */
export type PromotionPayout = {
  itemId: string;
  price: number;
  saleFee: number;
  shipping: number;
};

export function canQuotePayout(item: Opportunity, campaign: Campaign) {
  // Percentuais de aporte e boost não comprovam o crédito monetário ao vendedor.
  return item.listingStatus === 'active' && !item.boosted && !(item.meliPercentage && item.meliPercentage > 0)
    && ['DEAL', 'LIGHTNING', 'DOD', 'SELLER_CAMPAIGN', 'PRICE_DISCOUNT'].includes(campaign.type);
}

const cents = (amount: number) => Math.round(amount * 100);

/** O custo interno inclui produto e despesas adicionais, nunca tarifa ou frete já cotados. */
export function promotionEconomics(item: Opportunity, cost?: number | null, price?: number | null) {
  const values = pricing(item, price);
  const quote = item.payout;
  if (!quote || !values.price || quote.itemId !== item.itemId || quote.price !== values.price) {
    return { ...values, receivable: null };
  }
  const sale = cents(values.price);
  const receivable = sale - cents(quote.saleFee) - cents(quote.shipping);
  const contribution = cost && Number.isFinite(cost) && cost > 0 ? receivable - cents(cost) : null;
  return {
    ...values, receivable: receivable / 100,
    contribution: contribution === null ? null : contribution / 100,
    margin: contribution === null ? null : Math.round(contribution * 10000 / sale) / 100,
  };
}
