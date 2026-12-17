'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import CostCharts from './CostCharts';
import { ArrowUpRight, Boxes, ChevronRight, Clock3, Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import { fetchOperation } from '@/lib/operation-client';
import { saoPauloDay } from '@/lib/iso-week';
import { comparable, groupCosts, largestDeviations, totals, type CostOrder, type Deviation, type Grouping } from '@/lib/pcp/cost-dashboard';
import { MaterialCostSummary } from '@/components/production/MaterialCostSummary';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const money = (n: number) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const number = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 8 });
const percent = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
const date = (day: string) => day.split('-').reverse().join('/');
const op = (row: CostOrder) => 'OP ' + String(row.number).padStart(7, '0');
const signed = (n: number, format: (v: number) => string) => (n > 0 ? '+' : n < 0 ? '−' : '') + format(Math.abs(n));
const tone = (delta: number) => delta > 0 ? 'text-destructive' : delta < 0 ? 'text-emerald-700' : '';
const groups = { product: 'Produto', order: 'OP', day: 'Dia', month: 'Mês' };
const size = 25;
const duration = (ms: number) => [
  ms >= 3600000 && Math.floor(ms / 3600000) + ' h',
  ms >= 60000 && Math.floor(ms / 60000) % 60 + ' min',
  (ms % 60000 !== 0 || !ms) && number(ms % 60000 / 1000) + ' s',
].filter(Boolean).join(' ');

function Highlights({ title, entries, type, open }: {
  title: string; entries: Deviation[]; type: 'materials' | 'time' | 'losses'; open: (order: CostOrder) => void;
}) {
  const Icon = type === 'materials' ? Boxes : type === 'time' ? Clock3 : TriangleAlert;
  return <Card className="min-w-0 p-4">
    <h4 className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-muted-foreground" />{title}</h4>
    {!entries.length && <p className="mt-3 text-sm text-muted-foreground">Sem desvios com dados comparáveis.</p>}
    <div className="mt-2 divide-y">
      {entries.map(({ row, name, planned, actual, delta, unit }, index) => {
        const format = type === 'time' ? duration : (v: number) => number(v) + ' ' + unit;
        return <button key={index} type="button" onClick={() => open(row)}
          className="block w-full rounded-sm py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex flex-wrap items-center justify-between gap-1">
            <span className="break-all font-medium">{name}</span>
            <strong className={tone(delta)}>{type === 'materials' ? signed(delta / planned * 100, percent) : signed(delta, format)}</strong>
          </span>
          <span className="block text-xs text-muted-foreground">{op(row)} · {format(planned)} → {format(actual)}</span>
        </button>;
      })}
    </div>
  </Card>;
}

function OrderDetail({ row, close }: { row: CostOrder; close: () => void }) {
  return <Dialog open onOpenChange={open => !open && close()}>
    <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
      <DialogHeader><DialogTitle>{op(row)} · {row.sku}</DialogTitle></DialogHeader>
      <div className="min-w-0 space-y-3">
        <p className="text-sm">{row.name} · Concluída em {date(row.day)}</p>
        {row.lots.length > 0 && <div className="flex flex-wrap gap-2">{row.lots.map(code =>
          <Button key={code} asChild variant="outline" size="sm">
            <Link href={'/estoque/lotes/detalhes?lote=' + encodeURIComponent(code)}>Lote {code}<ArrowUpRight className="ml-2 h-4 w-4" /></Link>
          </Button>)}</div>}
        <MaterialCostSummary cost={row.cost} />
      </div>
    </DialogContent>
  </Dialog>;
}

function DashboardResults({ rows, mode, group, excess, setExcess }: {
  rows: CostOrder[]; mode: Grouping; group: (mode: Grouping) => void;
  excess: boolean; setExcess: (value: boolean) => void;
}) {
  const [page, setPage] = useState(0);
  const [selected, select] = useState<CostOrder | null>(null);
  const [expanded, expand] = useState<string | null>(null);
  const stats = useMemo(() => totals(rows), [rows]);
  const deviations = useMemo(() => largestDeviations(rows, excess), [rows, excess]);
  const grouped = useMemo(() => groupCosts(rows, mode), [rows, mode]);
  const pages = Math.ceil(grouped.length / size);
  if (!rows.length) return <Card className="p-8 text-center text-sm text-muted-foreground" role="status">
    Nenhuma OP concluída com esses filtros. Confira o período e o produto ou número da OP.
  </Card>;
  return <>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Card className="p-4"><p className="text-sm">Custo previsto</p>
        <p className="mt-2 text-2xl font-semibold">{stats.count ? money(stats.planned) : '—'}</p></Card>
      <Card className="p-4"><p className="text-sm">Custo real</p>
        <p className="mt-2 text-2xl font-semibold">{stats.count ? money(stats.actual) : '—'}</p></Card>
      <Card className="p-4"><p className="text-sm">Desvio de custo</p>
        <p className={'mt-2 flex flex-wrap items-baseline gap-2 text-2xl font-semibold ' + tone(stats.delta)}>
          {stats.count ? signed(stats.delta, money) : '—'}
          {stats.percent != null && <span className="text-sm">{signed(stats.percent, percent)}</span>}</p></Card>
      <Card className="p-4"><p className="text-sm">OPs com custos comparáveis</p>
        <p className="mt-2 text-2xl font-semibold">{stats.count} <span className="text-base font-normal text-muted-foreground">de {rows.length} {rows.length === 1 ? 'concluída' : 'concluídas'}</span></p></Card>
    </div>
    {(stats.internalPlanned > 0 || stats.internalActual > 0) && (
      <p className="rounded-md border bg-muted/40 px-4 py-3 text-sm">
        <strong>Semiacabados já incluídos em outras OPs</strong>
        <span className="mt-1 block text-muted-foreground">
          O consolidado desconta {money(stats.internalPlanned)} do previsto e {money(stats.internalActual)} do real
          nas OPs de origem. Os gráficos e a tabela agrupada mostram a parcela restante.
          Selecione <strong>OP</strong> na tabela para ver os custos integrais.
        </span>
      </p>
    )}
    {stats.count < rows.length && <p className="text-sm text-muted-foreground">
      Os totais e os gráficos comparam apenas OPs com os dois custos completos. Consulte a visão por OP para ver os valores disponíveis nas demais.
    </p>}
    {stats.count > 0 && <CostCharts rows={rows} />}
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Maiores desvios</h3>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={excess} onChange={e => setExcess(e.target.checked)} />
          Somente acima do previsto
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Até três {excess ? 'aumentos' : 'aumentos ou reduções'} por indicador, do maior para o menor. Selecione um desvio para ver a OP.</p>
      <div className="grid gap-3 lg:grid-cols-3">
        <Highlights title="Consumo por insumo" type="materials" entries={deviations.materials} open={select} />
        <Highlights title="Tempo de produção" type="time" entries={deviations.time} open={select} />
        <Highlights title="Perdas" type="losses" entries={deviations.losses} open={select} />
      </div>
    </section>
    <Card className="min-w-0 [&_tr>*:last-child]:pr-20">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h3 className="text-lg font-semibold">Comparação de custos</h3>
        <div className="flex rounded-md bg-muted p-1" role="group" aria-label="Agrupar por">
          {(Object.keys(groups) as Grouping[]).map(key => <Button type="button" key={key} aria-pressed={mode === key}
            size="sm" variant="ghost" className={mode === key ? 'bg-background text-primary shadow-sm' : ''}
            onClick={() => { group(key); setPage(0); expand(null); }}>{groups[key]}</Button>)}
        </div>
      </div>
      <Table>
        <TableHeader><TableRow>
          <TableHead>{groups[mode]}</TableHead><TableHead>{mode === 'order' ? 'Conclusão' : 'OPs comparáveis'}</TableHead>
          {['Previsto','Real','Diferença','Variação'].map(label => <TableHead key={label} className="text-right">{label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>{grouped.slice(page * size, (page + 1) * size).map(entry => {
          const first = entry.orders[0];
          const single = mode === 'order';
          const planned = single ? first.cost.plan?.totalCents : entry.count ? entry.planned : null;
          const actual = single ? first.cost.totalCents : entry.count ? entry.actual : null;
          const label = single ? op(first) + ' · ' + first.sku : mode === 'product' ? first.sku : date(entry.key);
          return <TableRow key={entry.key}>
            <TableCell className="min-w-48">
              <button type="button" className="flex items-center gap-1 font-semibold text-primary hover:underline"
                aria-expanded={single ? undefined : expanded === entry.key}
                onClick={() => single ? select(first) : expand(expanded === entry.key ? null : entry.key)}>
                {label}<ChevronRight className={'h-4 w-4 ' + (expanded === entry.key ? 'rotate-90' : '')} />
              </button>
              {(single || mode === 'product') && <span className="block max-w-sm text-xs text-muted-foreground">{first.name}</span>}
              {entry.internalActual > 0 && <span className="block text-xs text-muted-foreground">
                {money(entry.internalActual)} já incluídos em outras OPs
              </span>}
              {single && !comparable(first) && <span className="text-xs text-amber-700">{planned == null ? 'Previsão incompleta' : 'Real incompleto'}</span>}
              {expanded === entry.key && <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                {entry.orders.map(row => <button type="button" className="block text-left text-xs hover:underline" key={row.number}
                  onClick={() => select(row)}>{op(row)} · {row.sku} · {date(row.day)}</button>)}
              </div>}
            </TableCell>
            <TableCell>{single ? date(first.day) : entry.count + ' de ' + entry.orders.length}</TableCell>
            <TableCell className="whitespace-nowrap text-right">{planned != null ? money(planned) : '—'}</TableCell>
            <TableCell className="whitespace-nowrap text-right">{actual != null ? money(actual) : '—'}</TableCell>
            <TableCell className={'whitespace-nowrap text-right font-medium ' + tone(entry.delta)}>{entry.count ? signed(entry.delta, money) : '—'}</TableCell>
            <TableCell className="text-right">{entry.percent != null ? signed(entry.percent, percent) : '—'}</TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>
      {pages > 1 && <div className="flex items-center justify-end gap-3 p-3 text-sm">
        <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</Button>
        {page + 1} de {pages}
        <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Próxima</Button>
      </div>}
    </Card>
    {selected && <OrderDetail row={selected} close={() => select(null)} />}
  </>;
}

const defaultPeriod = () => {
  const to = saoPauloDay(new Date());
  return { from: to.slice(0, 7) + '-01', to };
};
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export default function CostDashboard() {
  const [mode, group] = useState<Grouping>('product');
  const [excess, setExcess] = useState(false);
  const params = useSearchParams();
  const [period, setPeriod] = useState(() => {
    const from = params.get('from');
    const to = params.get('to');
    const day = z.string().date();
    return from && to && from <= to && day.safeParse(from).success && day.safeParse(to).success
      ? { from, to } : defaultPeriod();
  });
  const [product, setProduct] = useState(() => params.get('produto') ?? '');
  const [order, setOrder] = useState('');
  const [version, refresh] = useState(0);
  const [response, setResponse] = useState<{ key: string; data?: CostOrder[]; error?: string }>();
  const { from, to } = period;
  const invalid = !from || !to || from > to;
  const key = from + '/' + to + '/' + version;
  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ view: 'costs', from, to });
    fetchOperation<CostOrder[]>('/api/operations/production-orders?' + params, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResponse({ key, data }); })
      .catch(error => { if (!controller.signal.aborted) setResponse({ key, error: error.message }); });
    return () => controller.abort();
  }, [invalid, from, to, key]);
  const filtered = useMemo(() => {
    const term = normalize(product);
    const num = order.trim().replace(/^0+(?=\d)/, '');
    return (response?.data ?? []).filter(row => (!num || String(row.number) === num)
      && (!term || normalize(row.sku + ' ' + row.name).includes(term)));
  }, [order, product, response]);
  return <section className="min-w-0 space-y-4 pt-2 tabular-nums">
    <div>
      <h2 className="text-xl font-semibold">Custos de produção</h2>
      <p className="text-sm text-muted-foreground">OPs com conclusão registrada no quadro, pelo horário de São Paulo. A diferença é o custo real menos o previsto.</p>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm font-medium">De
        <Input type="date" aria-label="Conclusão de" value={from} max={to} onChange={e => setPeriod({ from: e.target.value, to })} />
      </label>
      <label className="space-y-1 text-sm font-medium">Até
        <Input type="date" aria-label="Conclusão até" value={to} min={from} onChange={e => setPeriod({ from, to: e.target.value })} />
      </label>
      <label className="min-w-44 flex-1 space-y-1 text-sm font-medium">Produto
        <Input type="search" aria-label="Produto ou SKU" placeholder="Nome ou SKU" value={product} onChange={e => setProduct(e.target.value)} />
      </label>
      <label className="w-32 space-y-1 text-sm font-medium">OP
        <Input type="search" inputMode="numeric" aria-label="Número da OP" placeholder="Número" value={order} onChange={e => setOrder(e.target.value)} />
      </label>
      <Button variant="outline" onClick={() => { setPeriod(defaultPeriod()); setProduct(''); setOrder(''); setExcess(false); }}>Limpar filtros</Button>
      <Button disabled={invalid || response?.key !== key} onClick={() => refresh(v => v + 1)}>
        <RefreshCw className="mr-2 h-4 w-4" />Atualizar
      </Button>
    </div>
    {invalid ? <p role="alert" className="text-sm text-destructive">Confira as datas de início e fim.</p>
      : response?.key !== key ? <p role="status" className="flex items-center gap-2 py-6 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Carregando custos…</p>
      : response.error ? <p role="alert" className="text-sm text-destructive">{response.error}</p>
      : <DashboardResults key={JSON.stringify([key, product, order])} rows={filtered} mode={mode} group={group} excess={excess} setExcess={setExcess} />}
  </section>;
}
