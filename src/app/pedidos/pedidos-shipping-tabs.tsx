'use client';

import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  MAIN_SHIPPING_TABS,
  SECONDARY_SHIPPING_TABS,
  SHIPPING_TAB_LABELS,
  type ShippingCounts,
  type ShippingTab,
} from './filters';
const isSecondaryShippingTab = (t: ShippingTab) => SECONDARY_SHIPPING_TABS.includes(t);
const shippingCountClass = (t: ShippingTab) =>
  t === 'problems'
    ? 'bg-amber-100 text-amber-800'
    : t === 'done'
      ? 'bg-emerald-100 text-emerald-800'
      : 'bg-accent text-accent-foreground';
import { cn } from '@/lib/utils';

type Props = {
  value: ShippingTab;
  /** null enquanto os contadores não chegam (mostra "…"). */
  counts: ShippingCounts | null;
  onChange: (tab: ShippingTab) => void;
};

export function PedidosShippingTabs({ value, counts, onChange }: Props) {
  const secondaryActive = isSecondaryShippingTab(value);
  const [open, setOpen] = useState(secondaryActive);
  useEffect(() => {
    if (secondaryActive) setOpen(true);
  }, [secondaryActive]);

  const toggleLabel =
    !open && secondaryActive ? SHIPPING_TAB_LABELS[value] : open ? 'Menos abas' : 'Mais abas';

  const renderTab = (tab: ShippingTab, secondary: boolean) => {
    const selected = tab === value;
    return (
      <button
        key={tab}
        type="button"
        role="tab"
        aria-selected={selected}
        onClick={() => onChange(tab)}
        className={cn(
          'inline-flex items-center gap-2 rounded-full px-3 py-2 transition-colors',
          secondary ? 'text-xs' : 'text-sm sm:text-base',
          selected ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <span>{SHIPPING_TAB_LABELS[tab]}</span>
        <span className={cn('rounded-full px-1.5 text-xs tabular-nums', shippingCountClass(tab))}>
          {counts ? (counts[tab] ?? 0).toLocaleString('pt-BR') : '…'}
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-1 rounded-2xl bg-muted p-1.5">
        <div
          role="tablist"
          aria-label="Organização por envio"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
        >
          {MAIN_SHIPPING_TABS.map((tab) => renderTab(tab, false))}
          {open ? SECONDARY_SHIPPING_TABS.map((tab) => renderTab(tab, true)) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={`${toggleLabel}: ${open ? 'ocultar' : 'mostrar'} abas secundárias`}
            className={cn(
              'inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-xs font-medium hover:bg-card',
              !open && secondaryActive
                ? 'bg-card text-primary shadow-sm'
                : 'text-muted-foreground',
            )}
          >
            {toggleLabel}
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
          </button>
        </div>
      </div>
    </div>
  );
}
