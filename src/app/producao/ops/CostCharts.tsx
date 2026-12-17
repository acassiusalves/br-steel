'use client';

import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card } from '@/components/ui/card';
import { groupCosts, type CostOrder } from '@/lib/pcp/cost-dashboard';

type CostGroup = ReturnType<typeof groupCosts>[number];
const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const month = (key: string) => monthNames[Number(key.slice(5)) - 1] + '/' + key.slice(0, 4);
const axis = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (cents: number) => currency.format(cents / 100);
const change = new Intl.NumberFormat('pt-BR', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 });
const variation = (group: CostGroup) => group.percent == null ? '—' : change.format(group.percent / 100);
const tone = (delta: number) => delta > 0 ? 'text-destructive' : delta < 0 ? 'text-emerald-700' : 'text-muted-foreground';

function Legend() {
  return <div className="flex gap-4 text-xs text-muted-foreground">
    <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-muted-foreground" />Previsto</span>
    <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" />Real</span>
  </div>;
}

function MonthTooltip({ active, payload }: { active?: boolean; payload?: { payload: CostGroup }[] }) {
  const group = payload?.[0]?.payload;
  if (!active || !group) return null;
  return <div className="space-y-1 rounded-md border bg-popover p-3 text-xs text-popover-foreground shadow-md">
    <p className="font-semibold">{month(group.key)} · {group.count} {group.count === 1 ? 'OP' : 'OPs'}</p>
    <p>Previsto {money(group.planned)}</p>
    <p>Real {money(group.actual)}</p>
    <p className={'font-medium ' + tone(group.delta)}>Diferença {group.delta > 0 && '+'}{money(group.delta)}</p>
  </div>;
}

function MonthlyChart({ months }: { months: CostGroup[] }) {
  return <div className="overflow-x-auto">
    <ul className="sr-only">{months.map(m => <li key={m.key}>
      {month(m.key)}, previsto {money(m.planned)}, real {money(m.actual)}, diferença {money(m.delta)}
    </li>)}</ul>
    <div className={months.length === 1 ? 'h-48' : 'h-64'} style={{ minWidth: months.length * 90 + 78 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={months} barSize={32} barGap={6} accessibilityLayer margin={{ top: 10, right: 6, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <YAxis width={72} tickLine={false} axisLine={false} fontSize={11} stroke="hsl(var(--muted-foreground))"
            tickFormatter={value => 'R$ ' + axis.format(value / 100)} />
          <XAxis dataKey="key" axisLine={false} tickLine={false} interval={0} height={46}
            tick={({ x, y, index }) => {
              const entry = months[index];
              return <g transform={`translate(${x},${y})`} textAnchor="middle" fontSize={12}>
                <text y={11} className="fill-foreground">{month(entry.key)}</text>
                <text y={29} className={'fill-current font-medium ' + tone(entry.delta)}>{variation(entry)}</text>
              </g>;
            }} />
          <Tooltip content={<MonthTooltip />} cursor={{ fill: 'hsl(var(--muted))' }} />
          <Bar dataKey="planned" name="Previsto" radius={[4, 4, 0, 0]} isAnimationActive={false} fill="hsl(var(--muted-foreground))" />
          <Bar dataKey="actual" name="Real" radius={[4, 4, 0, 0]} isAnimationActive={false} fill="hsl(var(--primary))" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  </div>;
}

function ProductChart({ products }: { products: CostGroup[] }) {
  const max = products.reduce((n, p) => Math.max(n, p.planned, p.actual), 1);
  return <ul className="grid max-h-72 grid-cols-[minmax(0,1fr)_auto] gap-3 overflow-y-auto pr-1">
    {products.map(p => <li key={p.key} className="col-span-2 grid grid-cols-subgrid items-center text-right text-xs">
      <div className="col-span-2 mb-1 flex items-baseline justify-between gap-2 text-left">
        <span className="truncate" title={p.orders[0].name}><strong className="font-semibold">{p.key}</strong>
          <span className="ml-2 text-muted-foreground">{p.orders[0].name}</span>
        </span>
        <span className={'font-medium ' + tone(p.delta)}>{variation(p)}</span>
      </div>
      {p.internalActual > 0 && <span className="col-span-2 text-left text-xs text-muted-foreground">
        {money(p.internalActual)} já incluídos em outras OPs
      </span>}
      <div className="h-2 rounded-sm bg-muted"><div className="h-full rounded-sm bg-muted-foreground" style={{ width: (p.planned / max * 100) + '%' }} /></div>
      <span><span className="sr-only">Previsto </span>{money(p.planned)}</span>
      <div className="h-2 rounded-sm bg-muted"><div className="h-full rounded-sm bg-primary" style={{ width: (p.actual / max * 100) + '%' }} /></div>
      <span className="font-medium"><span className="sr-only">Real </span>{money(p.actual)}</span>
    </li>)}
  </ul>;
}

export default function CostCharts({ rows }: { rows: CostOrder[] }) {
  const [sku, setSku] = useState('');
  const products = useMemo(() => groupCosts(rows, 'product').filter(p => p.count)
    .sort((a, b) => b.actual - a.actual), [rows]);
  const selected = products.find(p => p.key === sku);
  const months = useMemo(() => groupCosts(selected?.orders ?? rows, 'month').filter(m => m.count).reverse(), [rows, selected]);
  return <div className="grid gap-3 xl:grid-cols-2">
    <Card className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Evolução mensal</h3>
        {products.length > 1 && <select aria-label="Produto da evolução mensal" value={sku} onChange={e => setSku(e.target.value)}
          className="h-8 max-w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring sm:max-w-[55%]">
          <option value="">Todos os produtos</option>
          {products.map(p => <option key={p.key} value={p.key}>{p.key} · {p.orders[0].name}</option>)}
        </select>}
      </div>
      <Legend />
      <MonthlyChart months={months} />
    </Card>
    <Card className="min-w-0 space-y-3 p-4">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Custo por produto</h3>
        <Legend />
      </div>
      <ProductChart products={products} />
    </Card>
  </div>;
}
