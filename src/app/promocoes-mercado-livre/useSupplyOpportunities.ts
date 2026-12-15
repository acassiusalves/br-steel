'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PromotionAccount } from '@/lib/ml-promotions';
import { groupSupply, type SupplyOptions, type SupplyPage, type SupplySnapshot } from '@/lib/promotion-supply';
import { errorText, requestPromotion } from './promotion-display';

type Target = { accountId: string; promotionId: string; type: string; cursor?: string };
type Batch = { pages: SupplyPage[]; supply: SupplySnapshot };
type State = {
  key: string; batches: Batch[]; warnings: string[]; loading: boolean; hasMore: boolean;
};
const blank: State = { key: '', batches: [], warnings: [], loading: true, hasMore: false };
const pageRounds = 6;

export function useSupplyOpportunities(accounts: PromotionAccount[], options: SupplyOptions) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<State>(blank);
  const run = useRef<(() => void) | null>(null);
  const scope = JSON.stringify(accounts.filter(a => a.connected).map(a => [a.accountId, a.name]));
  const key = revision + ':' + scope;
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const loadMore = useCallback(() => run.current?.(), []);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    const names = new Map<string, string>(JSON.parse(scope));
    const queue: Target[] = [];
    const batches: Batch[] = [];
    const warnings = new Set<string>();
    let running = false;
    const publish = (loading: boolean) => {
      if (!signal.aborted) setState({ key, batches: [...batches], warnings: [...warnings], loading, hasMore: queue.length > 0 });
    };
    async function request(targets: Target[]): Promise<void> {
      try {
        const result = await requestPromotion<'compare'>({ action: 'compare', campaigns: targets }, signal);
        if (signal.aborted) return;
        batches.push(result);
        for (const message of result.supply.warnings) warnings.add(message);
        for (const page of result.pages) {
          const prefix = names.get(page.accountId) + ' · ' + page.campaign.name;
          for (const message of page.warnings) warnings.add(prefix + ' · ' + message);
          if (page.partial) warnings.add(prefix + ' · Consulta parcial.');
          if (page.nextCursor) queue.push({
            accountId: page.accountId, promotionId: page.campaign.promotionId, type: page.campaign.type, cursor: page.nextCursor,
          });
        }
      } catch (error) {
        if (signal.aborted) return;
        // Isole falhas mesmo quando ambas as campanhas pertencem ao mesmo vendedor.
        if (targets.length === 2) {
          for (const target of targets) if (!signal.aborted) await request([target]);
        } else warnings.add([names.get(targets[0].accountId), targets[0].promotionId, errorText(error)].join(' · '));
      }
    }
    async function round() {
      if (signal.aborted || running) return;
      running = true;
      publish(true);
      try {
        for (let i = 0; i < pageRounds && queue.length && !signal.aborted; i++) {
          await request(queue.splice(0, 2));
          publish(true);
        }
      } finally {
        running = false;
        publish(false);
      }
    }
    async function discover() {
      const targets: Target[][] = [];
      for (const [accountId, name] of names) {
        if (signal.aborted) return;
        try {
          const data = await requestPromotion<'campaigns'>({ action: 'campaigns', accountId }, signal);
          if (data.partial) warnings.add(name + ' · Lista parcial de campanhas.');
          targets.push(data.campaigns.map(({ promotionId, type }) => ({ accountId, promotionId, type })));
        } catch (error) {
          warnings.add(name + ' · ' + errorText(error));
        }
      }
      if (signal.aborted) return;
      // Intercalar contas para não esgotar o lote inicial com o primeiro vendedor.
      for (let i = 0; targets.some(list => i < list.length); i++) {
        for (const list of targets) if (list[i]) queue.push(list[i]);
      }
      run.current = round;
      await round();
    }
    setState({ ...blank, key });
    void discover();
    return () => { abort.abort(); run.current = null; };
  }, [scope, key]);

  // Não apresentar nem por um render resultados da seleção anterior.
  const current = state.key === key ? state : blank;
  const { batches, warnings, loading, hasMore } = current;
  const { reserveDays, excessDays, project } = options;
  const period = batches[0]?.supply;
  const mixedDays = batches.some(b => b.supply.from !== period?.from || b.supply.to !== period?.to);
  const groups = useMemo(() => mixedDays ? [] : groupSupply(
    batches.flatMap(b => b.pages), batches.flatMap(b => b.supply.rows), { reserveDays, excessDays, project }, Math.max(Date.now(), now),
  ), [batches, reserveDays, excessDays, project, now, mixedDays]);
  return {
    groups, loading, hasMore: hasMore && !mixedDays, loadMore, refresh,
    partial: loading || hasMore || warnings.length > 0 || mixedDays,
    warnings: mixedDays ? ['O dia mudou durante a leitura. Atualize a análise.'] : warnings,
    asOf: period?.asOf ?? null, from: period?.from ?? null, to: period?.to ?? null,
  };
}
