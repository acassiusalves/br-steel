'use client';

import type { StockCommitment } from '@/lib/pcp/material-release';
import { useEffect, useState } from 'react';
import { fetchOperation, notifyOperationsChanged } from '@/lib/operation-client';
export { combineStock, type StockRow } from '@/lib/supply-stock';
import type { SupplyMirror } from '@/types/supply';

export const mirrorUrl = '/api/operations/supplies/mirror';
export const classificationChannel = 'brsteel-catalog-classification';

const productionChannel = 'brsteel-pcp-insumos';

export function notifySupplyChange() {
  notifyOperationsChanged();
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(productionChannel);
  channel.postMessage('refresh');
  channel.close();
}

export function useMirror() {
  const [holds, setHolds] = useState<Map<string, StockCommitment> | null>(null);
  const [items, setItems] = useState<SupplyMirror[]>([]);
  const [warnings, warn] = useState<string[]>([]);
  const [loading, wait] = useState(true);
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(v => v + 1);

  useEffect(() => {
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(classificationChannel) : null;
    if (channel) channel.onmessage = refresh;
    const production = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(productionChannel) : null;
    if (production) production.onmessage = () => { notifyOperationsChanged(); refresh(); };
    const onVisible = () => { if (!document.hidden) refresh(); };
    const interval = window.setInterval(onVisible, 300000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      production?.close();
      channel?.close();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    wait(true);
    // O saldo local pode voltar antes da consulta de reservas da mesma baixa.
    setHolds(null);
    fetchOperation<StockCommitment[]>(mirrorUrl + '?view=reservations', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setHolds(new Map(data.map(r => [r.sku, r]))); })
      .catch(() => { if (!controller.signal.aborted) setHolds(null); });
    fetchOperation<SupplyMirror[]>(mirrorUrl, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setItems(result.data);
      warn(result.warnings);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setItems(old => old.map(item => ({ ...item, physical: null, virtual: null, locations: [], unavailable: true })));
      warn(['Espelho do Bling indisponível. ' + error.message]);
    }).finally(() => { if (!controller.signal.aborted) wait(false); });
    return () => controller.abort();
  }, [version]);
  return { items, warnings, loading, refresh, holds: loading ? null : holds };
}
