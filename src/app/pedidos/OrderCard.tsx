import { ProductThumbnail } from '@/components/products/product-thumbnail';
import { useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  Clipboard,
  Link2,
  PackageCheck,
  Printer,
  RefreshCw,
  Truck,
  User,
  CreditCard,
  Tags,
  ExternalLink,
} from 'lucide-react';
import { Dispatch } from './Dispatch';
import { Button } from '@/components/ui-v2/button';
import { orderStage, type OrderRow, type OrderLine, type OrdersData } from '@/lib/finished/orders';
import { money, date } from '../estoque/acabados/controls';
import { cn } from '@/lib/utils';

export const displayDate = (value: string) =>
  value !== '0000-00-00' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : '—';
const tabs = [
  ['Cliente', User],
  ['Logística', Truck],
  ['Pagamento', CreditCard],
] as const;
export function OrderCard({
  r,
  data,
  open,
  toggle,
  selected,
  choose,
  link,
  print,
  refresh,
  busy,
  advance,
}: {
  r: OrderRow;
  data: OrdersData;
  open: boolean;
  toggle: () => void;
  selected: boolean;
  choose: () => void;
  link: (line: OrderLine) => void;
  print: () => void;
  refresh: () => void;
  busy: boolean;
  advance: (step: string) => void;
}) {
  const [detail, set] = useState('Cliente');
  const [copied, copy] = useState(false);
  const first = r.lines[0],
    stage = orderStage(r);
  const ready = data.canPick && !r.blocked && !r.picked;
  return (
    <article
      className={cn(
        'overflow-hidden rounded-xl border bg-card text-sm shadow-sm',
        selected && 'border-primary ring-1 ring-primary/25',
      )}
    >
      <div className="flex items-center gap-3 px-4 py-4 sm:px-5">
        {data.canPick && (
          <input
            className="h-4 w-4"
            type="checkbox"
            disabled={busy || !!r.blocked || r.cancelled || r.released}
            aria-label={'Selecionar pedido ' + r.id}
            checked={selected}
            onChange={choose}
          />
        )}
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-left sm:gap-5"
          onClick={toggle}
          aria-expanded={open}
        >
          <span className="hidden size-14 shrink-0 items-center justify-center rounded-lg border bg-muted text-slate-500 sm:flex">
            <ProductThumbnail src={first?.image} size={48} />
          </span>
          <span className="grid flex-1 min-w-0 items-center gap-3 lg:grid-cols-[1.4fr_1.1fr_0.75fr_1fr]">
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-1.5 text-xs">
                {(r.sample || r.fixture) && (
                  <span className="text-slate-500">{r.sample ? 'Amostra anonimizada' : 'Simulação'}</span>
                )}
                <strong className="rounded bg-slate-100 px-1.5 py-1">{r.store}</strong>
                {r.uf && <span className="rounded border px-1.5">{r.uf}</span>}
                <span className="text-slate-500">{displayDate(r.date)}</span>
              </span>
              <strong className="mt-1.5 block break-words">
                #{r.id}{' '}
                <span className="text-xs font-normal text-slate-500">
                  {r.reference || 'Bling ' + r.number}
                </span>
              </strong>
              <span className="block truncate text-xs text-slate-600">{r.customer}</span>
            </span>
            <span className="min-w-0">
              <span className="line-clamp-2 font-medium">{first?.name || 'Sem itens'}</span>
              <span className="mt-1 block truncate text-xs text-slate-500">
                {first?.sku || 'Sem SKU'}
                {r.lines.length > 1
                  ? '  + ' + (r.lines.length - 1) + (r.lines.length === 2 ? ' item' : ' itens')
                  : ''}
              </span>
            </span>
            <span>
              <strong>{money(r.total)}</strong>
              <span className="block text-xs text-slate-500">
                {r.lines.reduce((n, i) => n + i.quantity, 0)} un.
              </span>
            </span>
            <span className="flex flex-wrap gap-1.5 items-center lg:flex-col lg:items-start">
              <span
                className={cn(
                  'rounded-full px-2 py-1 font-semibold text-xs',
                  r.cancelled
                    ? 'bg-gray-100'
                    : r.picked
                      ? 'bg-emerald-50 text-emerald-800'
                      : r.blocked
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-accent text-accent-foreground',
                )}
              >
                {stage}
              </span>
              <span className="text-xs text-slate-500">
                {r.status} · {r.invoice ? 'NF ' + r.invoice : 'Sem NF'}
              </span>
              {r.pack && <span className="text-xs text-slate-500">Pacote {r.pack}</span>}
              {r.printed && <span className="text-xs text-slate-500">Documento gerado</span>}
            </span>
          </span>
          <ChevronDown size={18} className={cn('shrink-0 transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {open && (
        <div className="space-y-4 border-t p-4 sm:p-5">
          <div className="flex flex-wrap gap-3 items-center text-xs">
            <span>
              Bling <strong>{r.number}</strong>
            </span>
            <span>
              Loja <strong>{r.reference || '—'}</strong>
            </span>
            <button
              className="inline-flex gap-1 text-primary items-center"
              onClick={async () => {
                await navigator.clipboard.writeText('BRP-' + r.id);
                copy(true);
              }}
            >
              <Clipboard size={13} />
              {copied ? 'Copiado' : 'BRP-' + r.id}
            </button>
            <button
              className="ml-auto flex gap-2 items-center text-primary"
              disabled={busy}
              onClick={refresh}
            >
              <RefreshCw size={14} />
              Atualizar pedidos
            </button>
          </div>
          {r.blocked && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{r.blocked}</p>}
          <div className="rounded-lg border divide-y">
            {r.lines.map((l, idx) => (
              <div key={l.id + '-' + idx} className="flex flex-wrap gap-3 p-3 items-center">
                {l.image && <ProductThumbnail src={l.image} size={40} />}
                <span className="min-w-48 flex-1">
                  <strong>
                    {l.quantity} × {l.name}
                  </strong>
                  <span className="block text-xs text-slate-500">
                    SKU vendido · {l.sku || 'Sem SKU'} · {money(l.price)} por unidade
                  </span>
                  {data.canPick &&
                    (l.error ? (
                      <span className="text-xs text-amber-800">{l.error}</span>
                    ) : (
                      <span className="block mt-1 text-xs text-emerald-800">
                        {r.picked ? 'Conferido' : l.needs.some((n) => n.kit) ? 'Kit' : 'Separar'} ·{' '}
                        {l.needs.map((n) => n.quantity + ' × ' + n.sku).join(' + ')}
                        {l.binding &&
                          (l.binding.scope === 'line' ? ' · Apenas neste pedido' : ' · Vínculo da loja')}
                      </span>
                    ))}
                </span>
                {data.manage && l.editable && !r.cancelled && !r.fulfillment && !r.picked && (
                  <Button disabled={busy} variant="outline" size="sm" onClick={() => link(l)}>
                    <Link2 size={15} />
                    {l.binding ? 'Revisar vínculo' : 'Vincular produto'}
                  </Button>
                )}
                {data.manage && l.direct && (
                  <Link
                    className="text-xs text-primary"
                    href={'/produtos/sku~' + encodeURIComponent(l.direct)}
                  >
                    Ver produto
                  </Link>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {tabs.map(([name, Icon]) => (
              <Button
                key={name}
                variant={detail === name ? 'secondary' : 'ghost'}
                aria-pressed={detail === name}
                size="sm"
                onClick={() => set(name)}
              >
                <Icon size={15} />
                {name}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 px-2 text-sm text-slate-600">
            {detail === 'Cliente' ? (
              <>
                <span>{r.customer || 'Cliente sem nome'}</span>
                <span>{[r.city, r.uf].filter(Boolean).join(' / ') || 'Localidade não informada'}</span>
              </>
            ) : detail === 'Logística' ? (
              <>
                <span>{r.service || 'Serviço não informado'}</span>
                <span>Previsão {displayDate(r.expected)}</span>
                {r.pack && <span>Pacote {r.pack}</span>}
                <span>Rastreio {r.tracking.join(', ') || '—'}</span>
                <span>Conferência {r.picked ? date(r.picked) : 'pendente'}</span>
              </>
            ) : (
              <>
                <span>Total {money(r.total)}</span>
                <span>Frete {money(r.freight)}</span>
                <span>Comissão {money(r.fee)}</span>
                <span>Parcelas {r.paidIn || '—'}</span>
              </>
            )}
          </div>
          {r.timeline.length > 0 && (
            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer">Histórico do pedido</summary>
              {r.timeline.map((t, k) => (
                <p key={k} className="mt-2">
                  {date(t.at)} · {t.name}
                </p>
              ))}
            </details>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
            {data.canPick && !r.cancelled && <Dispatch rows={[r]} />}
            {r.invoiceUrl && (
              <Button asChild variant="outline" size="sm">
                <a href={r.invoiceUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} />
                  Nota fiscal
                </a>
              </Button>
            )}
            {ready && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => advance(r.separating ? 'reset' : 'separate')}
                >
                  {r.separating ? 'Voltar à fila' : 'Iniciar separação'}
                </Button>
                <Button variant="outline" size="sm" disabled={busy} onClick={print}>
                  <Printer size={14} />
                  Imprimir separação
                </Button>
                {!r.gate && (
                  <Button asChild variant="outline" size="sm">
                    <Link href={'/etiquetas?pedido=' + r.id}>
                      <Tags size={14} />
                      Etiquetas dos lotes
                    </Link>
                  </Button>
                )}
                {r.nextStep && (!data.flow.separate || r.separating) && (
                  <Button size="sm" disabled={busy} onClick={() => advance('checkpoint')}>
                    Concluir {r.nextStep}
                  </Button>
                )}
                {r.gate ? (
                  <span className="text-xs p-2 text-amber-800">{r.gate}</span>
                ) : (
                  <Button asChild size="sm">
                    <Link href={'/picking?pedido=' + encodeURIComponent('#' + r.id)}>
                      <PackageCheck size={14} />
                      Conferir
                    </Link>
                  </Button>
                )}
              </>
            )}
            {data.canPick && r.picked && !r.blocked && !r.released && (
              <Button size="sm" disabled={busy} onClick={() => advance('release')}>
                Liberar para expedição
              </Button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
