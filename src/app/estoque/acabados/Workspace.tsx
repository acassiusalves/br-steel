'use client';
import { useState, useRef, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { RefreshCw, ArrowLeft } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { actionNames, average, onHand, type Movement, type Command, type Overview } from '@/lib/finished/model';
import { date, money, api, type Props, Field, val } from './controls';
import { Register, Receiving, Transfer } from './Receiving';
import { Picking } from './Picking';
import { Labels } from './Labels';

export function StockWorkspace({ children }: { children: React.ReactNode }) {
  const params = useSearchParams();
  return params.get('tab') === 'acabados' ? (
    <Workspace initial={params.get('sku') ?? ''} initialTab={params.get('area') ?? 'Saldos'} />
  ) : (
    children
  );
}
function Workspace({ initial, initialTab }: { initial: string; initialTab: string }) {
  const [sku, select] = useState(initial);
  const [tab, setTab] = useState(initialTab);
  const [data, setData] = useState<Overview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const sending = useRef(false);
  const [q, query] = useState(initial);
  const [page, setPage] = useState(1);
  const revision = useRef(0);
  const load = useCallback(async () => {
    const current = ++revision.current;
    try {
      const res = await fetch(api, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      if (current === revision.current) setData(body.data);
    } catch (e) {
      if (current === revision.current) setError(String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const update = window.setInterval(() => {
      if (!document.hidden && !sending.current && tab === 'Saldos') void load();
    }, 300000);
    return () => window.clearInterval(update);
  }, [load, tab]);
  const attempt = useRef({ key: '', request: '' });
  async function save(command: Command): Promise<Movement | undefined> {
    if (sending.current || !data) return;
    sending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const key = JSON.stringify([data.version, command]);
    if (key !== attempt.current.key) attempt.current = { key, request: crypto.randomUUID() };
    try {
      const res = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: attempt.current.request, version: data.version, command }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      setNotice(actionNames[command.action] + ' · ' + result.event.note);
      await load();
      return result.event;
    } catch (e) {
      setError(String(e));
      return;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const tabs = [
    'Saldos',
    'Lotes',
    ...(data?.manage ? ['Etiquetas', 'Histórico'] : []),
    ...(data?.canReceive || data?.admin ? ['Receber'] : []),
    ...(data?.canPick ? ['Picking'] : []),
    ...(data?.admin ? ['Cadastro', 'Transferência', 'Custos'] : []),
  ];
  const active = tabs.includes(tab) ? tab : 'Saldos';
  const props = data && { data, sku, select, save };
  function go(next: string, value = '') {
    setTab(next);
    setError('');
    setNotice('');
    query(value);
    setPage(1);
    const params = new URLSearchParams({ tab: 'acabados', area: next });
    if (value) params.set('sku', value);
    history.replaceState(null, '', '?' + params);
  }
  const matches = (...values: unknown[]) => !q || values.join(' ').toLowerCase().includes(q.toLowerCase());
  const products = data?.products.filter((p) => matches(p.name, p.sku, p.group, p.gtin, p.deposit)) ?? [];
  const lots =
    data?.lots.filter((l) =>
      matches(l.sku, l.code, l.serial, l.opNumber, l.document, l.proof, l.status, l.deposit),
    ) ?? [];
  const events =
    data?.events.filter((e) =>
      matches(
        e.actor,
        e.order,
        e.note,
        e.document,
        e.sku,
        e.id,
        e.ref,
        actionNames[e.action],
        ...e.lines.flatMap((l) => [
          l.lot,
          l.sku,
          l.orderSku,
          data.lots.find((r) => r.code === l.lot)?.opNumber,
          data.lots.find((r) => r.code === l.lot)?.serial,
        ]),
      ),
    ) ?? [];
  const size = 30;
  const listSize = ['Saldos', 'Custos'].includes(active)
    ? products.length
    : active === 'Lotes'
      ? lots.length
      : events.length;
  const start = (page - 1) * size;
  const list = ['Saldos', 'Lotes', 'Histórico', 'Custos'].includes(active);
  return (
    <DashboardLayout>
      <main className="min-w-0 flex-1 space-y-5 p-4 md:p-8">
        <Link href="/estoque" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <ArrowLeft size={16} />
          Estoque geral
        </Link>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-bold tracking-tight">Produtos acabados</h2>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setError('');
              void load();
            }}
          >
            <RefreshCw size={16} className="mr-2" />
            Atualizar
          </Button>
        </header>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
            {notice}
          </p>
        )}
        {data?.warnings.length ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {data.warnings.join(' ')}
          </p>
        ) : null}
        {!data && !error && <p>Consultando estoque…</p>}
        {data && props && (
          <>
            <nav className="flex flex-wrap gap-2">
              {tabs.map((t) => (
                <Button
                  key={t}
                  size="sm"
                  disabled={busy}
                  variant={active === t ? 'default' : 'outline'}
                  onClick={() => go(t)}
                >
                  {t}
                </Button>
              ))}
            </nav>
            <fieldset
              disabled={busy || !data.ledger}
              className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6"
            >
              {list && (
                <Input
                  aria-label="Pesquisar"
                  placeholder="Buscar SKU, lote, OP, serial, pedido ou operador"
                  value={q}
                  onChange={(e) => {
                    query(e.target.value);
                    setPage(1);
                  }}
                />
              )}
              {active === 'Saldos' &&
                products.slice(start, start + size).map((p) => {
                  const qty = onHand(data.lots, p.sku),
                    balance = data.balances.find((b) => b.sku === p.sku)?.balance;
                  const diff = balance?.physical != null ? balance.physical - qty : null;
                  return (
                    <div key={p.sku} className="grid gap-3 border-t py-4 text-sm md:grid-cols-4">
                      <div>
                        <strong>{p.sku}</strong>
                        <p>{p.name}</p>
                        <p className="text-muted-foreground">
                          {p.kind === 'virtual' ? 'Kit virtual' : p.owner === 'local' ? 'Local' : 'Bling'} ·{' '}
                          {p.account} · Dep. {p.deposit}
                        </p>
                        {p.transit && <strong className="text-amber-700">Em trânsito · picking bloqueado</strong>}
                      </div>
                      <div>
                        {p.kind === 'final' ? (
                          <>
                            <b>{qty}</b> em lotes ativos
                            {data.admin && <p>Média de entradas {money(average(data.lots, p.sku))}</p>}
                          </>
                        ) : (
                          <div>
                            {p.parts?.map((part) => (
                              <p key={part.sku}>
                                {part.quantity} × {part.sku}
                              </p>
                            ))}
                            Capacidade compartilhada ·{' '}
                            {p.parts?.length
                              ? Math.min(
                                  ...p.parts.map((part) =>
                                    data.products.find((r) => r.sku === part.sku)?.transit
                                      ? 0
                                      : Math.floor(onHand(data.lots, part.sku) / part.quantity),
                                  ),
                                )
                              : '—'}
                          </div>
                        )}
                      </div>
                      <div>
                        {p.owner === 'bling' ? (
                          <>
                            Físico {balance?.physical ?? '—'} · Virtual {balance?.virtual ?? '—'}
                            <p className="text-xs">{balance && date(balance.asOf)}</p>
                            {p.kind === 'final' && diff !== null && diff !== 0 && (
                              <p className="font-medium text-amber-700">Diferença de {diff} un.</p>
                            )}
                          </>
                        ) : (
                          'Saldo local'
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            select(p.sku);
                            go('Lotes', p.sku);
                          }}
                        >
                          Lotes
                        </Button>
                        {data.admin && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              select(p.sku);
                              go('Cadastro', p.sku);
                            }}
                          >
                            Editar
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              {active === 'Custos' &&
                data.admin &&
                products.slice(start, start + size).map((p) => {
                  const rows = data.lots.filter((l) => l.sku === p.sku && l.status === 'active');
                  const known = rows.filter((l) => l.cost != null);
                  const picked = data.events
                    .filter(
                      (e) => e.action === 'pick' && !data.events.some((r) => r.ref === e.id && r.action === 'undo'),
                    )
                    .flatMap((e) => e.lines)
                    .filter((l) => l.sku === p.sku);
                  const cost = data.catalog.find(
                    (i) => i.sku === p.sku && !i.conflict && (!p.blingId || i.id === p.blingId),
                  )?.cost;
                  return (
                    <div key={p.sku} className="grid gap-3 border-t py-4 text-sm md:grid-cols-4">
                      <div>
                        <strong>{p.sku}</strong>
                        <p>{p.name}</p>
                      </div>
                      <div>
                        Custo comercial atual<p>{money(cost)}</p>
                      </div>
                      <div>
                        Média ponderada das entradas
                        <p>
                          {money(average(rows, p.sku))} · {known.length} de {rows.length} lotes com custo
                        </p>
                        {rows.map((l) => (
                          <p key={l.code}>
                            {l.code} · {money(l.cost)}{' '}
                            {l.basis === 'manual' ? 'informado' : l.basis === 'bling' ? 'Bling' : ''}
                          </p>
                        ))}
                      </div>
                      <div>
                        Picking acumulado antes de devoluções
                        <p>
                          {picked.length && picked.every((l) => l.unitCost != null)
                            ? money(picked.reduce((n, l) => n + l.unitCost! * l.quantity, 0))
                            : '—'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              {active === 'Lotes' &&
                lots.slice(start, start + size).map((l) => (
                  <details key={l.code} className="border-t py-3 text-sm">
                    <summary className="cursor-pointer">
                      <b>{l.sku}</b> · {l.code} · {l.remaining}/{l.quantity} un. ·{' '}
                      {l.status === 'active' ? 'Ativo' : l.status === 'pending' ? 'Aguardando Bling' : 'Anulado'}{' '}
                      {l.opNumber ? ' · OP ' + l.opNumber : ''}
                    </summary>
                    <div className="my-3 space-y-2 rounded-md bg-muted p-4">
                      <p>
                        {date(l.created)} · {l.owner} · Dep. {l.deposit} · {l.document} {l.proof}{' '}
                        {l.serial && ' · SN ' + l.serial}
                      </p>
                      {data.admin && (
                        <p>
                          Custo unitário {money(l.cost)}{' '}
                          {l.basis === 'bling' ? '(referência Bling)' : l.basis === 'manual' ? '(informado)' : ''}
                        </p>
                      )}
                      {data.manage && (
                        <Button size="sm" variant="outline" onClick={() => go('Histórico', l.code)}>
                          Rastrear lote
                        </Button>
                      )}
                      {data.canSend && l.status === 'pending' && !l.sentAt && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            const confirmation = window.prompt(
                              'Esta entrada REAL acrescenta ' +
                                l.quantity +
                                ' unidades de ' +
                                l.sku +
                                ' no depósito ' +
                                l.deposit +
                                ' da conta ' +
                                l.account +
                                '. Se já foi lançada, use somente a conciliação. Digite ENVIAR ' +
                                l.code,
                            );
                            if (confirmation) void save({ action: 'send', lot: l.code, confirmation });
                          }}
                        >
                          Enviar entrada ao Bling
                        </Button>
                      )}
                      {l.sentAt && <p>Tentativa de envio em {date(l.sentAt)}. Consulte o código do lote no Bling.</p>}
                      {data.admin && l.status !== 'void' && (
                        <form
                          className="flex flex-wrap items-end gap-3"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const f = new FormData(e.currentTarget),
                              document = val(f, 'document');
                            if (l.status === 'pending')
                              void save({
                                action: 'resolve',
                                lot: l.code,
                                confirmed: (e.nativeEvent as SubmitEvent).submitter?.id !== 'void-' + l.code,
                                document,
                              });
                            else
                              void save({ action: 'count', lot: l.code, quantity: Number(f.get('count')), document });
                          }}
                        >
                          {l.status === 'active' && (
                            <Field
                              name="count"
                              label="Contagem física do lote"
                              type="number"
                              min={0}
                              max={l.quantity}
                            />
                          )}
                          <Field
                            name="document"
                            label={
                              l.status === 'pending'
                                ? 'Comprovante do ERP ou motivo da anulação'
                                : 'Referência do inventário'
                            }
                          />
                          <Button>
                            {l.status === 'pending' ? 'Confirmar entrada já lançada' : 'Conciliar inventário'}
                          </Button>
                          {l.status === 'pending' && (
                            <Button variant="destructive" id={'void-' + l.code}>
                              Anular pendência
                            </Button>
                          )}
                        </form>
                      )}
                    </div>
                  </details>
                ))}
              {active === 'Histórico' &&
                events.slice(start, start + size).map((event) => <History key={event.id} {...props} event={event} />)}
              {list && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
                  {listSize ? listSize + ' registros' : 'Nenhum registro encontrado.'}
                  {listSize > size && (
                    <div className="flex gap-2">
                      <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                        Anterior
                      </Button>
                      <Button variant="outline" disabled={start + size >= listSize} onClick={() => setPage(page + 1)}>
                        Próxima
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {active === 'Cadastro' && <Register {...props} />}
              {active === 'Receber' && <Receiving {...props} />}
              {active === 'Transferência' && <Transfer {...props} />}
              {active === 'Picking' && <Picking {...props} />}
              {active === 'Etiquetas' && <Labels {...props} />}
            </fieldset>
          </>
        )}
      </main>
    </DashboardLayout>
  );
}

function History({ event: e, data, save }: Props & { event: Movement }) {
  const refs = data.events.filter((r) => r.ref === e.id);
  return (
    <details className="border-t py-3 text-sm">
      <summary className="cursor-pointer">
        {date(e.at)} · <strong>{actionNames[e.action]}</strong> {e.order && ' · Pedido #' + e.order} · {e.note}{' '}
        {refs.some((r) => r.action === 'undo') && ' · Estornado'}
      </summary>
      <p className="my-2 break-all text-muted-foreground">
        {e.actor} · {e.document} · {e.id}
      </p>
      {e.lines.map((l, i) => (
        <p key={i}>
          {l.volume && 'Vol. ' + l.volume + ' · '}
          {l.orderSku && l.orderSku !== l.sku ? 'Kit ' + l.orderSku + ' → ' : ''}
          {l.sku} · {l.lot} · {l.quantity} un. · {l.owner} · Dep. {l.deposit}{' '}
          {data.admin && l.unitCost && ' · ' + money(l.unitCost)}
        </p>
      ))}
      {data.admin && e.action === 'pick' && <p>Custo efetivo {money(e.totalCost)}</p>}
      {e.action === 'pick' && data.admin && !refs.some((r) => r.action === 'undo') && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            const f = new FormData(ev.currentTarget),
              document = val(f, 'document');
            if ((ev.nativeEvent as SubmitEvent).submitter?.id === 'undo-' + e.id)
              void save({ action: 'undo', event: e.id, reason: document });
            else
              void save({
                action: 'return',
                event: e.id,
                lot: val(f, 'lot'),
                quantity: Number(f.get('quantity')),
                document,
              });
          }}
        >
          <select name="lot" className="h-10 rounded-md border bg-background" aria-label="Lote para devolução">
            {Array.from(new Set(e.lines.map((l) => l.lot))).map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
          <Field name="quantity" label="Unidades" type="number" initial={1} />
          <Field name="document" label="Comprovante ou motivo" />
          <Button>Receber devolução</Button>
          {!refs.length && (
            <Button id={'undo-' + e.id} variant="destructive">
              Estornar pedido inteiro
            </Button>
          )}
        </form>
      )}
    </details>
  );
}
