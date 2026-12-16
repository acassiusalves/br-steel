'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Printer, Factory, X } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Parcel } from './Parcel';
import { Dispatch } from './Dispatch';
import { Button } from '@/components/ui-v2/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui-v2/dialog';
import {
  orderApi,
  physicalDemand,
  monthRange,
  type OrdersData,
  type OrderLine,
  type OrderRow,
} from '@/lib/finished/orders';
import { getSavedThermalPrinter, listThermalPrinters } from '@/lib/print/qz-print';
import { field } from '../estoque/acabados/controls';
import { Mapping } from './Mapping';
import { OrderCard } from './OrderCard';
import { PedidosEmpty, PedidosError, PedidosLoading, PedidosPagination } from './pedidos-list-states';
import { PedidosShippingTabs } from './pedidos-shipping-tabs';
import { PedidosFilterBar } from './pedidos-filter-bar';
import {
  defaults,
  filterRows,
  inTab,
  SHIPPING_TAB_LABELS,
  type Filters,
  type ShippingCounts,
  type ShippingTab,
} from './filters';
import { DemandAction } from './DemandAction';
import { Flow } from './Flow';
import { signalOrders, subscribeOrders } from './updates';
import { printOrders } from './documents';
const target = (o: OrderRow) => ({ id: o.id, revision: o.revision });
const size = 20;
function Queue() {
  const params = useSearchParams();
  const [f, filters] = useState(() => {
    const from = params.get('from'),
      to = params.get('to');
    const valid = (s: string | null): s is string =>
      !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s));
    return valid(from) && valid(to) && from <= to ? { ...defaults(), from, to } : defaults();
  });
  const [tab, selectTab] = useState<ShippingTab>('all');
  const [show, more] = useState(false);
  const [plan, planning] = useState(params.get('demanda') === '1');
  const [page, paginate] = useState(1);
  const [open, expand] = useState('');
  const [selection, select] = useState<string[]>([]);
  const [data, setData] = useState<OrdersData>();
  const [busy, working] = useState(false);
  const [loading, wait] = useState(true);
  const [error, warn] = useState('');
  const [note, notify] = useState('');
  const [mapping, map] = useState<{ row: OrderRow; line: OrderLine }>();
  const [printing, preview] = useState<OrderRow[]>([]);
  const [format, layout] = useState('label');
  const [printers, available] = useState<string[]>([]);
  const [printer, pick] = useState('');
  const serial = useRef(0);
  const pending = useRef(false);
  const { from, to } = f;
  const load = useCallback(async () => {
    const n = ++serial.current;
    wait(true);
    warn('');
    try {
      const res = await fetch(orderApi + '?' + new URLSearchParams({ from, to }), { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      if (n === serial.current) {
        setData(json.data);
        select([]);
      }
    } catch (e) {
      if (n === serial.current) {
        warn(e instanceof Error ? e.message : String(e));
        setData(undefined);
      }
    } finally {
      if (n === serial.current) wait(false);
    }
  }, [from, to]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const update = () => {
      if (!document.hidden && !busy && !selection.length && !mapping && !printing.length) void load();
    };
    let debounce = 0;
    const fresh = () => {
      clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        if (!pending.current) update();
      }, 350);
    };
    const unsubscribe = subscribeOrders(fresh);
    const events = new EventSource(orderApi + '/updates');
    events.onmessage = fresh;
    const timer = window.setInterval(update, 120000);
    window.addEventListener('focus', update);
    return () => {
      events.close();
      unsubscribe();
      clearTimeout(debounce);
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [load, busy, mapping, printing.length, selection.length]);
  function change(patch: Partial<Filters>) {
    filters((prev) => ({ ...prev, ...patch }));
    select([]);
    paginate(1);
  }
  function choose(t: ShippingTab) {
    selectTab(t);
    select([]);
    paginate(1);
  }
  function clear() {
    filters(defaults());
    choose('all');
  }
  const rows = data?.rows ?? [],
    base = filterRows(rows, f),
    today = monthRange().to;
  const counts = Object.fromEntries(
    (Object.keys(SHIPPING_TAB_LABELS) as ShippingTab[]).map((t) => [
      t,
      base.filter((r) => inTab(r, t, today)).length,
    ]),
  ) as ShippingCounts;
  const filtered = base.filter((r) => inTab(r, tab, today));
  const pages = Math.ceil(filtered.length / size),
    current = Math.min(page, pages || 1);
  const visible = filtered.slice((current - 1) * size, current * size);
  const chosen = visible.filter((r) => selection.includes(r.id));
  const eligible = visible.filter((r) => !r.blocked && !r.cancelled && !r.released);
  const count = [f.uf, f.store, f.status, f.picked, f.invoice, f.printed, f.service].filter(Boolean).length;
  const demand = plan ? physicalDemand(filtered) : [];
  async function save(change: unknown, after?: () => Promise<void>) {
    if (!data || pending.current) return false;
    pending.current = true;
    working(true);
    warn('');
    notify('');
    let sent = false;
    try {
      if (after) {
        const res = await fetch(orderApi + '?' + new URLSearchParams({ from, to }), { cache: 'no-store' });
        const fresh = await res.json();
        if (!res.ok) throw new Error(fresh.error);
        const latest: OrdersData = fresh.data;
        if (
          !latest.canPick ||
          data.version !== latest.version ||
          printing.some(
            (r) =>
              !latest.rows.some((n) => n.id === r.id && n.revision === r.revision && !n.picked && !n.blocked),
          )
        )
          throw new Error('Pedidos ou estoque alterados. Atualize a lista antes de imprimir.');
        await after();
        sent = true;
        preview([]);
      }
      const r = await fetch(orderApi, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: crypto.randomUUID(), version: data.version, change }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error);
      signalOrders();
      notify(after ? 'Documento de separação gerado.' : 'Atualização registrada no BR Steel.');
      await load();
      return true;
    } catch (e) {
      warn(
        (sent ? 'Documento gerado, mas sem confirmação do registro. Confira antes de repetir. ' : '') +
          (e instanceof Error ? e.message : String(e)),
      );
      return false;
    } finally {
      working(false);
      pending.current = false;
    }
  }
  const advance = (list: OrderRow[], step: string) =>
    save({ action: 'stage', orders: list.map(target), step });
  const checklist = chosen.every((r) => !r.picked);
  const checkboxes = ['store', 'uf', 'service', 'status', 'invoice', 'printed', 'picked'] as const;
  const names = {
    store: 'Loja / marketplace',
    uf: 'UF',
    service: 'Serviço de envio',
    status: 'Situação no Bling',
    invoice: 'Com nota',
    printed: 'Documento gerado',
    picked: 'Conferido',
  };
  return (
    <div className="flex min-w-0 flex-col gap-6 pb-32">
      <div className="ops-header">
        <h1 className="ops-title">Pedidos</h1>
        <div className="flex flex-wrap gap-2">
          {data?.manage && <Flow value={data.flow} save={save} error={error} busy={busy} />}
          {data?.canPlan && (
            <Button size="sm" variant="outline" aria-pressed={plan} onClick={() => planning(!plan)}>
              <Factory size={15} />
              Demanda do PCP
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={loading || busy} onClick={() => void load()}>
            <RefreshCw size={15} />
            Atualizar
          </Button>
        </div>
      </div>
      <PedidosShippingTabs value={tab} counts={loading ? null : counts} onChange={choose} />
      <PedidosFilterBar
        total={filtered.length}
        revenue={filtered.reduce((a, b) => a + b.total, 0)}
        filters={f}
        loading={loading}
        onChange={change}
        show={() => more(!show)}
        open={show}
        count={count}
      />
      {show && (
        <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
          {checkboxes.map((k) => {
            const options =
              k === 'store' || k === 'uf' || k === 'service' || k === 'status'
                ? [...new Set(rows.map((r) => r[k]).filter(Boolean))].sort()
                : ['Sim', 'Não'];
            return (
              <label key={k} className="text-xs font-medium text-slate-600">
                {names[k]}
                <select
                  className={field + ' mt-1'}
                  value={f[k]}
                  onChange={(e) => change({ [k]: e.target.value })}
                >
                  <option value="">Todos</option>
                  {options.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            );
          })}
          <Button variant="ghost" className="self-end" onClick={clear}>
            Limpar filtros
          </Button>
        </div>
      )}
      {tab === 'today' || tab === 'upcoming' ? (
        <p className="text-xs text-slate-500">
          A previsão vem do campo de data prevista do pedido no Bling. O prazo de postagem pode ser diferente.
        </p>
      ) : null}
      {plan && data?.canPlan && (
        <div className="rounded-xl border bg-card p-5 space-y-3 text-sm">
          <strong>Demanda física dos pedidos filtrados</strong>
          <p className="text-slate-600">
            Pedidos pendentes com vínculo válido, sem os que aguardam revisão. O saldo dos lotes ativos é uma
            referência para este recorte. Confirme o saldo oficial no Bling antes de planejar a produção.
          </p>
          {demand.length ? (
            <div className="max-h-64 overflow-auto">
              {demand.map((d) => {
                const stock = data.availability[d.sku];
                return (
                  <div key={d.sku} className="flex flex-wrap justify-between gap-2 border-t py-2">
                    <strong>{d.sku}</strong>
                    <span>
                      {d.orders.size} {d.orders.size === 1 ? 'pedido' : 'pedidos'} · {d.quantity} un.
                    </span>
                    {stock && (
                      <span>
                        Dep. {stock.deposit} · {stock.owner === 'local' ? 'Local' : 'Bling'} ·{' '}
                        {stock.quantity} un. em lotes{' '}
                        {stock.quantity + stock.open < d.quantity && (
                          <strong className="text-amber-800">
                            {' '}
                            · {d.quantity - stock.quantity - stock.open === 1 ? 'Falta' : 'Faltam'}{' '}
                            {d.quantity - stock.quantity - stock.open} un.
                          </strong>
                        )}
                      </span>
                    )}
                    {stock && (
                      <DemandAction
                        data={data}
                        sku={d.sku}
                        amount={d.quantity}
                        rows={filtered.filter((o) => d.orders.has(o.id))}
                        from={from}
                        to={to}
                        done={(msg) => {
                          notify(msg);
                          void load();
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p>Sem demanda pendente neste recorte.</p>
          )}
        </div>
      )}
      {note && (
        <p role="status" className="text-sm text-emerald-700">
          {note}
        </p>
      )}
      {data?.suggestionsUnavailable && (
        <p className="text-sm text-amber-800">
          Sugestões comerciais indisponíveis. Os vínculos de estoque confirmados continuam válidos.
        </p>
      )}
      {error && data && !mapping && !printing.length && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      {loading ? (
        <PedidosLoading />
      ) : !data ? (
        <PedidosError message={error} onRetry={() => void load()} />
      ) : (
        <>
          {data.canPick && eligible.length > 0 && (
            <div className="flex justify-between flex-wrap gap-2 items-center text-xs text-slate-600">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={eligible.every((r) => selection.includes(r.id))}
                  onChange={(e) => select(e.target.checked ? eligible.map((r) => r.id) : [])}
                />
                Selecionar disponíveis da página
              </label>
              <span>
                {chosen.length
                  ? chosen.length + (chosen.length === 1 ? ' selecionado · ' : ' selecionados · ')
                  : ''}
                Exibindo {visible.length} de {filtered.length}
              </span>
            </div>
          )}
          {!filtered.length && <PedidosEmpty onShowAll={clear} />}
          {visible.map((r) => (
            <OrderCard
              key={r.id}
              r={r}
              data={data}
              open={open === r.id}
              toggle={() => expand(open === r.id ? '' : r.id)}
              selected={selection.includes(r.id)}
              choose={() =>
                select(selection.includes(r.id) ? selection.filter((i) => i !== r.id) : [...selection, r.id])
              }
              link={(line) => {
                warn('');
                map({ row: r, line });
              }}
              print={() => {
                warn('');
                preview([r]);
              }}
              refresh={() => void load()}
              busy={busy}
              advance={(step) => void advance([r], step)}
            />
          ))}
          <PedidosPagination
            totalPages={pages}
            page={current}
            onChange={(n) => {
              select([]);
              paginate(n);
              window.scrollTo(0, 0);
            }}
          />
          {chosen.length > 0 && (
            <div className="fixed inset-x-4 bottom-5 z-40 mx-auto flex w-fit max-w-[calc(100%-6rem)] flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm shadow-lg md:left-20">
              <strong>
                {chosen.length} {chosen.length === 1 ? 'selecionado' : 'selecionados'}
              </strong>
              <Dispatch rows={chosen} />
              {data.manage && <Parcel rows={chosen} save={save} error={error} busy={busy} />}
              {chosen[0]?.nextStep &&
                chosen.every(
                  (o) =>
                    o.nextStep === chosen[0].nextStep && !o.picked && (!data.flow.separate || o.separating),
                ) && (
                  <Button size="sm" disabled={busy} onClick={() => void advance(chosen, 'checkpoint')}>
                    Concluir {chosen[0].nextStep}
                  </Button>
                )}
              {checklist && (
                <Button
                  size="sm"
                  onClick={() => {
                    warn('');
                    preview(chosen);
                  }}
                >
                  <Printer size={14} />
                  Imprimir
                </Button>
              )}
              {chosen.every((r) => !r.picked && !r.separating) && (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="outline"
                  onClick={() => void advance(chosen, 'separate')}
                >
                  Iniciar separação
                </Button>
              )}
              {chosen.every((r) => r.separating) && (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="outline"
                  onClick={() => void advance(chosen, 'reset')}
                >
                  Voltar à fila
                </Button>
              )}
              {chosen.every((r) => r.picked) && (
                <Button disabled={busy} size="sm" onClick={() => void advance(chosen, 'release')}>
                  Liberar para expedição
                </Button>
              )}
              {!checklist && !chosen.every((r) => r.picked) && (
                <span>Selecione a mesma etapa para agir em lote.</span>
              )}
              <Button size="icon" variant="ghost" aria-label="Limpar seleção" onClick={() => select([])}>
                <X size={15} />
              </Button>
            </div>
          )}
        </>
      )}
      {data && mapping && (
        <Mapping
          row={mapping.row}
          line={mapping.line}
          data={data}
          save={save}
          close={() => map(undefined)}
          reload={load}
          busy={busy}
          error={error}
        />
      )}
      {printing.length > 0 && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !busy) preview([]);
          }}
        >
          <DialogContent>
            <DialogTitle>Imprimir separação</DialogTitle>
            <DialogDescription>
              {printing.length} {printing.length === 1 ? 'pedido' : 'pedidos'} · O código impresso abre a
              conferência do pedido ou pacote no picking. Documento para uso interno.
            </DialogDescription>
            <label className="text-sm">
              Documento
              <select
                className={field}
                value={format}
                onChange={(e) => {
                  layout(e.target.value);
                  pick('');
                }}
              >
                <option value="label">Etiqueta de separação · 100 × 150 mm</option>
                <option value="sheet">Ficha do pedido · A4</option>
              </select>
            </label>
            {format === 'label' && (
              <div className="space-y-2">
                <select
                  aria-label="Destino"
                  className={field}
                  value={printer}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="">Salvar PDF</option>
                  {printers.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      const devices = await listThermalPrinters();
                      available(devices);
                      const last = getSavedThermalPrinter();
                      if (last && devices.includes(last)) pick(last);
                      warn(devices.length ? '' : 'Nenhuma térmica encontrada.');
                    } catch {
                      warn('Abra o QZ Tray para localizar a impressora.');
                    }
                  }}
                >
                  Localizar térmicas
                </Button>
              </div>
            )}
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
            <Button
              disabled={busy}
              onClick={async () => {
                if (
                  await save({ action: 'stage', step: 'sheet', orders: printing.map(target) }, () =>
                    printOrders(printing, format === 'label', printer),
                  )
                )
                  preview([]);
              }}
            >
              {printer ? 'Imprimir na térmica' : 'Gerar PDF'}
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
export default function Page() {
  return (
    <Suspense>
      <DashboardLayout contentClassName="ops-shell text-foreground">
        <Queue />
      </DashboardLayout>
    </Suspense>
  );
}
