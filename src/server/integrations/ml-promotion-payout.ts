import 'server-only';

import type { PromotionPayout } from '@/lib/promotion-payout';
import type { Listing } from './ml-promotions';
import { asNumber, asRecord, type PromotionSeller } from './ml-promotions-client';

function amount(value: unknown) {
  const number = asNumber(value);
  return number !== null && number >= 0 && number <= 99_999_999 ? Math.round(number * 100) / 100 : null;
}

/** Simulação de uma unidade. O frete é a cotação do vendedor, não o preço pago pelo comprador. */
export async function quotePromotionPayout(
  seller: PromotionSeller, listing: Listing, price: number,
): Promise<PromotionPayout | null> {
  const { itemId, categoryId, listingTypeId, condition, freeShipping, shippingMode, logisticType } = listing;
  if (listing.status !== 'active' || listing.currency !== 'BRL' || !categoryId || !listingTypeId ||
    !condition || freeShipping === null || !shippingMode || !logisticType) return null;

  const shared = { category_id: categoryId, listing_type_id: listingTypeId, logistic_type: logisticType };
  try {
    const [fees, delivery] = await Promise.all([
      seller.get('/sites/MLB/listing_prices', {
        ...shared, price, currency_id: 'BRL', shipping_mode: shippingMode, quantity: 1,
      }, 5000),
      seller.get(`/users/${seller.sellerId}/shipping_options/free`, {
        ...shared, item_id: itemId, item_price: price, mode: shippingMode, condition,
        free_shipping: String(freeShipping), verbose: 'true',
      }, 5000),
    ]);
    const matches = (Array.isArray(fees) ? fees : [fees]).map(asRecord)
      .filter(fee => fee.listing_type_id === listingTypeId && fee.currency_id === 'BRL');
    const coverage = asRecord(asRecord(asRecord(delivery).coverage).all_country);
    if (matches.length !== 1 || coverage.currency_id !== 'BRL') return null;
    // Os dois valores já refletem os ajustes do ML. Não somar fixed_fee nem reaplicar discount.
    const saleFee = amount(matches[0].sale_fee_amount);
    const shipping = amount(coverage.list_cost);
    if (saleFee === null || shipping === null) return null;
    return { itemId, price, saleFee, shipping };
  } catch {
    // Falha de cotação não significa custo zero e não deve derrubar a lista.
    return null;
  }
}
