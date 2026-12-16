'use client';
import { Search, X, SlidersHorizontal } from 'lucide-react';
import { DateRangePicker } from '@/components/ui-v2/date-range-picker';
import type { Filters } from './filters';
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const toDate = (ymd: string) => new Date(`${ymd}T12:00:00`);
const toYmd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function PedidosFilterBar({
  filters,
  total,
  revenue,
  loading,
  onChange,
  show,
  open,
  count,
}: {
  filters: Filters;
  total: number;
  revenue: number;
  loading: boolean;
  onChange: (p: Partial<Filters>) => void;
  show: () => void;
  open: boolean;
  count: number;
}) {
  const search = filters.q;
  const setSearch = (q: string) => onChange({ q });
  const trimmed = search.trim();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex h-9 items-center gap-3 rounded-[10px] bg-muted px-3">
        <span className="text-xs text-muted-foreground">Pedidos</span>
        <span className="text-base font-medium tabular-nums">
          {loading ? '…' : total.toLocaleString('pt-BR')}
        </span>
        <span aria-hidden className="h-5 w-px bg-border" />
        <span className="text-xs text-muted-foreground">Valor dos pedidos</span>
        <span className="text-base font-medium tabular-nums">{loading ? '…' : brl(revenue)}</span>
      </div>

      <form
        className="relative min-w-[180px] flex-[1_1_220px] sm:max-w-[360px]"
        onSubmit={(e) => {
          e.preventDefault();

          onChange({ q: trimmed });
        }}
      >
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-muted-foreground"
        />
        <input
          aria-label="Buscar pedidos"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por pedido, SKU ou cliente"
          title="Use # para o número interno. Você também pode buscar por código do marketplace, cliente ou produto."
          className="h-9 w-full rounded-[10px] border-0 bg-muted pl-9 pr-8 text-sm outline-none focus:ring-2 focus:ring-ring/25"
        />
        {search ? (
          <button
            type="button"
            aria-label="Limpar busca"
            onClick={() => {
              setSearch('');
              if (filters.q) onChange({ q: '' });
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </form>
      <div className="ml-auto flex items-center gap-2 flex-wrap">
        <DateRangePicker
          date={{ from: toDate(filters.from), to: toDate(filters.to) }}
          onDateChange={(range) => {
            if (range?.from) onChange({ from: toYmd(range.from), to: toYmd(range.to ?? range.from) });
          }}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={show}
          className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-muted px-3 text-sm"
        >
          <SlidersHorizontal size={15} />
          Filtros{count > 0 ? ' (' + count + ')' : ''}
        </button>
      </div>
    </div>
  );
}
