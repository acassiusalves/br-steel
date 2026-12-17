import { classNames } from '@/lib/finished/classification';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { fetchOperation } from '@/lib/operation-client';
import type { BrSteelProduct } from '@/types/brsteel-product';
import { average, onHand, type Overview } from '@/lib/finished/model';
import { api, date, money } from '../estoque/acabados/controls';

export function useOperations(from: string, to: string, refresh: number) {
  const [state, set] = useState<{ info?: Overview; error?: string }>({});
  useEffect(() => {
    const ctl = new AbortController();
    const params = new URLSearchParams({ view: 'catalog' });
    if (from && to) {
      params.set('from', from);
      params.set('to', to);
    }
    const update = () =>
      fetchOperation<Overview>(api + '?' + params, { signal: ctl.signal })
        .then((r) => {
          if (!ctl.signal.aborted) set({ info: r.data });
        })
        .catch((e) => {
          if (!ctl.signal.aborted) set({ error: String(e) });
        });
    void update();
    const changes = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('brsteel-catalog-classification');
    if (changes) changes.onmessage = update;
    const timer = window.setInterval(() => {
      if (!document.hidden) void update();
    }, 300000);
    return () => {
      changes?.close();
      ctl.abort();
      window.clearInterval(timer);
    };
  }, [from, to, refresh]);
  return state;
}
export function createIndex(d?: Overview) {
  const keys = new Set(
    [
      ...(d?.products ?? []),
      ...(d?.catalog ?? []),
      ...(d?.ops ?? []),
      ...(d?.sales ?? []),
      ...(d?.sheets ?? []),
    ].map((p) => p.sku),
  );
  const catalog = new Map(d?.catalog.map((p) => [p.sku, p]));
  const products = new Map(d?.products.map((p) => [p.sku, p]));
  const sales = new Map(d?.sales.map((p) => [p.sku, p.quantity]));
  const balances = new Map(d?.balances.map((p) => [p.sku, p.balance]));
  return new Map(
    [...keys].map((sku) => {
      const p = products.get(sku),
        raw = catalog.get(sku);
      const conflict = raw?.conflict || !!(p?.blingId && raw && p.blingId !== raw.id);
      const b = conflict ? undefined : raw;
      const balance = balances.get(sku);
      const lots = d?.lots.filter((l) => l.sku === sku) ?? [];
      const total = onHand(lots, sku);
      const stock = p?.semiAccount && p.owner === 'local' ? total : b?.locations
        ? b.virtual
        : p?.transit
          ? 0
          : p?.owner === 'local'
            ? total
            : p
              ? balance?.virtual
              : b?.virtual;
      const ops = d?.ops.filter((o) => o.open && o.sku === sku);
      const sheet = d?.sheets.filter((s) => s.sku === sku);
      return [
        sku,
        {
          p,
          b,
          conflict,
          classification: conflict ? 'unknown' as const : p ? (p.semiAccount ? 'semi' as const : 'product' as const) : b?.classification ?? 'unknown' as const,
          balance,
          total,
          stock,
          cost: b?.cost,
          avg: average(lots, sku),
          sold: sales.get(sku),
          sheet,
          label: b?.status
            ? b.unkeyed
              ? 'Sem SKU'
              : b.ambiguous
                ? 'SKU repetido'
                : b.status
            : p?.transit
              ? 'Em trânsito'
              : conflict
                ? 'Conflito'
                : p?.owner === 'local'
                  ? 'Local'
                  : b?.active
                    ? 'Bling'
                    : b
                      ? 'Inativo'
                      : 'Sem confirmação',
          low: stock != null && b?.min != null && stock < b.min,
          production: ops?.reduce((n, o) => n + o.quantity, 0),
          ops,
        },
      ] as const;
    }),
  );
}
type Index = ReturnType<typeof createIndex>;
export function CatalogDetails({ info, sku, index }: { info: Overview; sku: string; index: Index }) {
  const r = index.get(sku);
  const { p, b, balance } = r ?? {};
  return (
    <div className="grid gap-4 bg-muted/40 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <strong>{p?.name || b?.name || sku}</strong>
        <p>
          {r?.label ?? 'Sem confirmação'} {b && ' · ID ' + b.id} · {p?.group ?? b?.format}
        </p>
        <p>{p?.kind === 'virtual' ? 'Kit virtual' : p && !p.semiAccount ? 'Produto acabado' : classNames[r?.classification ?? 'unknown']}</p>
        {info.admin && r?.classification !== 'supply' && !r?.conflict && !b?.ambiguous && !b?.unkeyed && (
          <Link className="underline" href={'/estoque?area=Cadastro&sku=' + encodeURIComponent(sku)}>
            Configurar produto
          </Link>
        )}
      </div>
      <div>
        <strong>{b?.locations ? 'Saldo na captura' : 'Estoque agora'}</strong>
        {b?.locations?.map((d) => (
          <p className="text-xs my-1" key={d.id}>
            {d.name} · Físico {d.physical ?? '—'} · Virtual {d.virtual ?? '—'}
          </p>
        ))}
        <p>
          Físico total {b?.physical ?? '—'} · Virtual total {b?.virtual ?? '—'}
        </p>
        <p>
          Mín. {b?.min ?? '—'} · Máx. {b?.max ?? '—'}
        </p>
        {p && p.owner !== 'local' && (
          <p>
            Dep. {p.deposit} · Físico {balance?.physical ?? '—'} · Virtual {balance?.virtual ?? '—'}
          </p>
        )}
        {b && (
          <p className="text-xs">
            {b.source} · Virtual {date(b.asOf)} · Físico {b.physicalAsOf ? date(b.physicalAsOf) : '—'}
          </p>
        )}
        {balance && <p>Depósito em {date(balance.asOf)}</p>}
        {p && (
          <Link className="underline" href={'/estoque/lotes?sku=' + encodeURIComponent(sku)}>
            {r?.total} em lotes ativos
          </Link>
        )}
      </div>
      <div>
        <strong>Produção agora</strong>
        <p>
          {r?.sheet?.map((s) => 'Ficha ' + s.code + ' · ' + s.steps + ' etapas').join(', ') || 'Sem ficha visível'}
        </p>
        <p>{r?.ops?.map((o) => 'OP ' + o.number + ' · ' + o.quantity + ' un.').join(', ') || 'Sem OP visível'}</p>
        <p>Vendas no período {r?.sold ?? '—'}</p>
      </div>
      {info.admin && (
        <div>
          <strong>Custos unitários</strong>
          <p>SKU no Bling {money(r?.cost)}</p>
          <p>Média das entradas com custo {money(r?.avg)}</p>
        </div>
      )}
    </div>
  );
}
export function exportRows(products: BrSteelProduct[], index: Index, admin: boolean) {
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  };
  const csv = [
    [
      'ID Bling',
      'Classificação',
      'Nome',
      'Físico',
      'Situação',
      'Leitura',
      'SKU',
      'GTIN',
      'Tipo',
      'Material',
      'Vínculo',
      'Saldo',
      'Depósito',
      'Em produção',
      'Vendas',
      ...(admin ? ['Custo Bling'] : []),
    ],
    ...products.map((p) => {
      const r = index.get(p.sku);
      return [
        r?.b?.id,
        classNames[r?.classification ?? "unknown"],
        r?.b?.name ?? r?.p?.name,
        r?.b?.physical,
        r?.b?.status,
        r?.b?.asOf,
        r?.b?.unkeyed ? '' : r?.b?.ambiguous ? p.sku.split(' · ID ')[0] : p.sku,
        p.gtin,
        p.productType,
        p.material,
        r?.label,
        r?.stock,
        r?.p?.deposit,
        r?.production,
        r?.sold,
        ...(admin ? [r?.cost] : []),
      ];
    }),
  ]
    .map((row) => row.map(cell).join(';'))
    .join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'produtos.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function combinedCatalog(rows: BrSteelProduct[], d?: Overview) {
  if (!d) return rows;
  const snapshot = !!d.preview;
  const merged = snapshot ? [] : [...rows],
    seen = new Set(merged.map((r) => r.sku));
  for (const p of snapshot
    ? [...d.catalog, ...d.products.filter((p) => p.deposit === d.preview?.deposit)]
    : [...d.products, ...d.catalog]) {
    if (seen.has(p.sku)) continue;
    seen.add(p.sku);
    merged.push({
      id: 'erp-' + p.sku,
      sku: p.sku,
      gtin: p.gtin ?? '',
      sourceSheets: [],
      productType: p.name,
      searchText: p.sku + ' ' + p.name + ' ' + (p.gtin ?? ''),
      brand: '',
      color: '',
      condition: '',
      material: '',
      grillThicknessMm: null,
      bodyThicknessMm: null,
      finish: '',
      widthCm: null,
      heightCm: null,
      depthCm: null,
      netWeightKg: null,
      grossWeightKg: null,
      itemsPerBox: null,
      format: '',
      installationType: '',
      targetAudience: '',
      problemSolved: '',
      antiCorrosion: '',
      ncm: '',
      cest: '',
      originCst: '',
      commercialUnit: '',
      productionType: '',
      itemType: '',
      manufacturer: '',
      countryOfOrigin: '',
      warrantyMonths: null,
      warrantyType: '',
      seoKeywords: '',
      missingFields: ['Ficha da planilha'],
      completenessScore: 0,
      qualityStatus: 'critical',
    });
  }
  return merged;
}
