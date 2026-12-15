'use client';

import { useEffect, useState } from 'react';
import { pricing, type Campaign, type Opportunity } from '@/lib/ml-promotions';
import { canQuotePayout, type PromotionPayout } from '@/lib/promotion-payout';
import { requestPromotion } from './promotion-display';

type Target = { item: Opportunity; campaign: Campaign };
type Quotes = Record<string, PromotionPayout | null>;

function targetPrice({ item, campaign }: Target) {
  return canQuotePayout(item, campaign) ? pricing(item).price : null;
}

// Uma cotação serve a todas as propostas com a mesma conta, anúncio e preço.
// Consulta em pequenos lotes, sem esperar pelas demais páginas da campanha.
export function usePromotionPayouts(accountId: string, offers: Target[], revision = 0) {
  const scope = accountId + ':' + revision;
  const [cache, setCache] = useState<{ scope: string; quotes: Quotes }>({ scope, quotes: {} });
  const quotes: Quotes = cache.scope === scope ? cache.quotes : {};
  const pending = new Map<string, { itemId: string; price: number }>();
  for (const offer of offers) {
    const price = targetPrice(offer);
    const itemId = offer.item.itemId;
    const key = itemId + ':' + price;
    if (price && quotes[key] === undefined) pending.set(key, { itemId, price });
    if (pending.size === 5) break;
  }

  // Mantém a requisição em andamento quando a lista recebe dados fora do lote atual.
  const batch = JSON.stringify([...pending.values()]);
  useEffect(() => {
    if (!accountId || batch === '[]') return;
    const read = new AbortController();
    const items: { itemId: string; price: number }[] = JSON.parse(batch);
    async function load() {
      const result = await requestPromotion<'quotes'>({ action: 'quotes', accountId, items }, read.signal).catch(() => null);
      if (read.signal.aborted) return;
      const additions: Quotes = {};
      items.forEach(({ itemId, price }, index) => {
        const quote = result?.quotes[index];
        additions[itemId + ':' + price] = quote?.itemId === itemId && quote.price === price ? quote : null;
      });
      setCache(previous => ({ scope, quotes: { ...(previous.scope === scope ? previous.quotes : {}), ...additions } }));
    }
    const timer = window.setTimeout(() => void load(), 180);
    return () => { window.clearTimeout(timer); read.abort(); };
  }, [accountId, batch, scope]);

  function quotedItem(target: Target): Opportunity {
    const price = targetPrice(target);
    return { ...target.item, payout: price ? quotes[target.item.itemId + ':' + price] : null };
  }
  return { quotedItem, loading: pending.size > 0 };
}
