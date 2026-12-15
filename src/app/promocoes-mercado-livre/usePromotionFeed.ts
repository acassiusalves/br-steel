'use client';

import { useEffect, useRef, useState } from 'react';
import type { Campaign, Opportunity } from '@/lib/ml-promotions';
import { campaignKey, errorText, itemKey, requestPromotion } from './promotion-display';

const PAGES_PER_ROUND = 10;

type CampaignPage = {
  items: Opportunity[];
  nextCursor: string | null;
  seenCursors: string[];
  total: number | null;
  warnings: string[];
  partial: boolean;
  error?: string;
};

type Snapshot = {
  campaigns: Campaign[];
  pages: Record<string, CampaignPage>;
  partial: boolean;
  error?: string;
};

const initialSnapshot: Snapshot = { campaigns: [], pages: {}, partial: false };

export function usePromotionFeed(accountId: string) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [loadingCampaigns, setLoadingCampaigns] = useState(true);
  const [loadingItems, setLoadingItems] = useState(false);
  const [revision, setRevision] = useState(0);
  const running = useRef(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const read = new AbortController();
    controller.current = read;
    running.current = false;

    async function start() {
      setSnapshot(initialSnapshot);
      setLoadingItems(false);
      setLoadingCampaigns(true);
      try {
        const result = await requestPromotion<'campaigns'>({ action: 'campaigns', accountId }, read.signal);
        if (read.signal.aborted) return;
        const fresh: Snapshot = { campaigns: result.campaigns, pages: {}, partial: result.partial };
        setSnapshot(fresh);
        setLoadingCampaigns(false);
        void loadPageRound(fresh, accountId, read.signal, running, setLoadingItems, setSnapshot);
      } catch (error) {
        if (read.signal.aborted) return;
        setSnapshot({ ...initialSnapshot, error: errorText(error) });
        setLoadingCampaigns(false);
      }
    }

    void start();
    return () => read.abort();
  }, [accountId, revision]);

  function loadMore(campaigns: Campaign[], retry: boolean) {
    if (!controller.current || running.current || loadingCampaigns) return;
    void loadPageRound(snapshot, accountId, controller.current.signal, running, setLoadingItems, setSnapshot, campaigns, retry);
  }

  return { ...snapshot, revision, loadingCampaigns, loadingItems, loadMore, refresh: () => setRevision((value) => value + 1) };
}

async function loadPageRound(
  current: Snapshot,
  accountId: string,
  signal: AbortSignal,
  running: { current: boolean },
  setLoading: (loading: boolean) => void,
  publish: (snapshot: Snapshot) => void,
  campaigns = current.campaigns,
  retry = false,
) {
  if (running.current || signal.aborted || !campaigns.length) return;
  running.current = true;
  setLoading(true);
  const pages = { ...current.pages };
  const retryKeys = new Set(retry ? campaigns.map(campaignKey).filter((key) => pages[key]?.error) : []);

  try {
    for (let request = 0; request < PAGES_PER_ROUND; request++) {
      const campaign = campaigns.find((entry) => retryKeys.has(campaignKey(entry)))
        ?? campaigns.find((entry) => !pages[campaignKey(entry)])
        ?? campaigns.find((entry) => {
          const page = pages[campaignKey(entry)];
          return page?.nextCursor && !page.error;
        });
      if (!campaign || signal.aborted) break;
      const key = campaignKey(campaign);
      const previous = pages[key];
      const restart = retryKeys.delete(key);
      const cursor = restart ? undefined : previous?.nextCursor ?? undefined;

      try {
        const result = await requestPromotion<'items'>({
          action: 'items', accountId, promotionId: campaign.promotionId, type: campaign.type, cursor,
        }, signal);
        if (signal.aborted) return;

        const items = new Map((restart ? [] : previous?.items ?? []).map((item) => [itemKey(item), item]));
        for (const item of result.items) items.set(itemKey(item), item);
        const seenCursors = restart ? [] : previous?.seenCursors ?? [];
        const total = result.total ?? (restart ? null : previous?.total ?? null);
        const warnings = Array.from(new Set([...(restart ? [] : previous?.warnings ?? []), ...result.warnings]));
        const stalled = result.nextCursor !== null && seenCursors.includes(result.nextCursor);
        const partial = result.partial || (!restart && previous?.partial === true);
        const missing = result.nextCursor === null && total !== null && items.size < total;

        pages[key] = {
          items: Array.from(items.values()), nextCursor: result.nextCursor,
          seenCursors: result.nextCursor ? [...seenCursors, result.nextCursor] : seenCursors,
          total, warnings, partial,
          error: stalled ? 'A paginação desta campanha deixou de avançar.'
            : missing ? 'O Mercado Livre encerrou a paginação antes de devolver o total informado.'
              : partial && result.nextCursor === null ? 'O Mercado Livre retornou uma consulta parcial para esta campanha.' : undefined,
        };
      } catch (error) {
        if (signal.aborted) return;
        pages[key] = {
          ...previous, items: previous?.items ?? [], nextCursor: previous?.nextCursor ?? null,
          seenCursors: previous?.seenCursors ?? [], total: previous?.total ?? null,
          warnings: previous?.warnings ?? [], partial: true, error: errorText(error),
        };
      }
      publish({ ...current, pages: { ...pages } });
    }
  } finally {
    if (!signal.aborted) {
      running.current = false;
      setLoading(false);
    }
  }
}
