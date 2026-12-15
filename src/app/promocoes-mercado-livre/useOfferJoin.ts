'use client';

import { useEffect, useRef, useState } from 'react';
import { promotionEconomics } from '@/lib/promotion-payout';
import { toast } from '@/hooks/use-toast';
import {
  rankOpportunity, requiresPrice, requiresStock,
  type Campaign, type Opportunity, type PromotionAccount, type PromotionPreview,
} from '@/lib/ml-promotions';
import { campaignKey, errorText, itemKey, money, requestPromotion } from './promotion-display';
import type { OfferRow } from './promotion-view';
import type { PromotionStatusResult } from './PromotionStatus';

export type OfferDetails = {
  row: OfferRow;
  button: HTMLButtonElement;
  receipt?: PromotionStatusResult;
  notice?: string;
};

export function offerKey(row: OfferRow) {
  return campaignKey(row.campaign) + ':' + itemKey(row.item);
}

export function suggestedJoin(row: OfferRow, total?: number) {
  const { item, campaign } = row;
  if (!item.actions.includes('join') || item.listingStatus !== 'active' || item.boosted ||
      requiresStock(campaign.type) || row.rank.score <= 0) return null;
  const values = promotionEconomics(item, total ?? item.blingProductCost);
  if (values.price === null || values.contribution === null || values.contribution <= 0) return null;
  return values.price;
}

// A lista e a prévia podem vir de consultas diferentes. Nunca aceitar automaticamente
// um novo preço, aporte, prazo ou estoque, mesmo se o preço anterior ainda for permitido.
function terms({ campaign: c, item: i }: { campaign: Campaign; item: Opportunity }) {
  return JSON.stringify([
    c.promotionId, c.type, c.name, c.status, c.start, c.end, c.deadline,
    i.itemId, i.offerId, i.sku, i.title, i.status, i.listingStatus, i.logistics,
    i.originalPrice, i.price, i.suggestedPrice, i.minPrice, i.maxPrice,
    i.listingType, i.freeShipping, i.meliFromCampaign, i.sellerFromCampaign,
    i.stock, i.minStock, i.maxStock, i.meliPercentage, i.sellerPercentage,
    i.start, i.end, i.boosted, i.boostedPrice, i.payout?.saleFee, i.payout?.shipping,
  ]);
}

function matchesSuggestion(preview: PromotionPreview, account: PromotionAccount, row: OfferRow, price: number, total?: number) {
  const { input } = preview;
  return input.accountId === account.accountId && input.operation === 'join' && !input.simulationOnly &&
    input.itemId === row.item.itemId && input.offerId === (row.item.offerId ?? undefined) &&
    input.type === row.campaign.type && input.promotionId === row.campaign.promotionId &&
    input.unitCost === total && input.stock === undefined && preview.finalPrice === price &&
    preview.item.actions.includes('join') && !preview.warnings.length && terms(preview) === terms(row) &&
    Date.parse(preview.expiresAt) > Date.now();
}

export function useOfferJoin(account: PromotionAccount, canWrite: boolean, refresh: () => void, open: (value: OfferDetails) => void) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<{ key: string; sending: boolean } | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function join(row: OfferRow, total: number | undefined, button: HTMLButtonElement) {
    const price = suggestedJoin(row, total);
    if (!canWrite || request.current || price === null) return;
    const { item, campaign } = row;
    if (rankOpportunity(item, campaign).score <= 0) {
      open({ row, button, notice: 'Confira o prazo e as condições da campanha antes de participar.' });
      return;
    }
    const key = offerKey(row);
    const read = new AbortController();
    request.current = read;
    setBusy({ key, sending: false });
    let sentReference: string | undefined;
    try {
      const preview = await requestPromotion<'preview'>({
        action: 'preview', operation: 'join', accountId: account.accountId,
        promotionId: campaign.promotionId, type: campaign.type,
        itemId: item.itemId, offerId: item.offerId ?? undefined,
        price: requiresPrice(campaign.type) ? price : undefined, unitCost: total,
      }, read.signal);
      if (read.signal.aborted || !button.isConnected || button.dataset.offer !== key) return;
      if (!preview.token || !preview.confirmation || !matchesSuggestion(preview, account, row, price, total)) {
        open({ row, button, notice: 'A oferta precisa de revisão. Confira as condições atualizadas. Nenhuma adesão foi enviada.' });
        return;
      }
      sentReference = preview.reference;
      setBusy({ key, sending: true });
      const receipt = await requestPromotion<'confirm'>({
        action: 'confirm', token: preview.token, confirmation: preview.confirmation,
      });
      if (receipt.outcome === 'verified') {
        toast({ title: 'Adesão confirmada', description: `${account.name} · ${campaign.name} · #${item.itemId} por ${money(price)}` });
        if (!read.signal.aborted) refresh();
      } else if (!read.signal.aborted) open({ row, button, receipt });
      else toast({ title: receipt.message, description: 'Referência ' + receipt.reference });
    } catch (failure) {
      if (sentReference) {
        // Depois do envio, uma falha de rede não significa que a adesão foi recusada.
        const receipt: PromotionStatusResult = {
          action: 'confirm', outcome: 'pending', reference: sentReference,
          message: 'Confira o resultado desta adesão antes de tentar novamente.',
        };
        if (read.signal.aborted) toast({ title: receipt.message, description: 'Referência ' + receipt.reference });
        else open({ row, button, receipt });
      } else if (!read.signal.aborted) {
        open({ row, button, notice: 'Nenhuma adesão foi enviada. ' + errorText(failure) });
      }
    } finally {
      request.current = null;
      if (!read.signal.aborted) setBusy(null);
    }
  }

  return { busy, join };
}
