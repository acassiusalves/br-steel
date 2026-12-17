'use client';
import { useState, useRef, useCallback, useEffect } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui-v2/dialog';
import { Inventory, Depots } from './Inventory';
import { usePathname, useRouter } from 'next/navigation';
import { useSearchParams } from 'next/navigation';
import { RefreshCw, Printer } from 'lucide-react';
import DashboardLayout from '@/components/dashboard-layout';
import { Button } from '@/components/ui-v2/button';
import { Input } from '@/components/ui-v2/input';
import { actionNames, average, canPrintLot, type Overview } from '@/lib/finished/model';
import { date, money, api, Field, val } from './controls';
import { MaterialCostSummary } from '@/components/production/MaterialCostSummary';
import { Register, Receiving, Transfer } from './Receiving';
import { useMovement } from './useMovement';
import { History } from './History';
import { Picking } from './Picking';
import { Labels } from './Labels';
import { OrderLabels } from './OrderLabels';

const paths: Record<string, string> = { Lotes: '/estoque/lotes', Picking: '/picking', Etiquetas: '/etiquetas' };
export function StockWorkspace() {
  const params = useSearchParams(),
    path = usePathname(),
    router = useRouter();
  const detailPage = path === '/estoque/lotes/detalhes';
  const area =
    params.get('area') ??
    (detailPage
      ? 'Detalhes'
      : path === '/etiquetas' && (params.get('sku') || params.get('lote'))
        ? 'Imprimir'
        : '');
  const legacy =
    path === '/estoque' && params.get('tab') === 'acabados' && Object.hasOwn(paths, area) && paths[area];
  useEffect(() => {
    if (legacy) {
      const query = new URLSearchParams(params.toString());
      query.delete('area');
      query.delete('tab');
      router.replace(legacy + '?' + query);
    }
  }, [legacy, params, router]);
  const view = Object.keys(paths).find((k) => paths[k] === path) ?? 'Saldos';
  const initial = params.get('sku') ?? '';
  const lot = params.get('lote') ?? '';
  const [sku, select] = useState(initial);
  useEffect(() => select(initial), [initial, area]);
  const [data, setData] = useState<Overview>();
  const [q, query] = useState('');
  useEffect(() => {
    query(area === 'Histórico' ? lot || initial : initial);
    setPage(1);
  }, [lot, initial, area]);
  const [page, setPage] = useState(1);
  const revision = useRef(0);
  const [readError, setReadError] = useState('');
  const endpoint = path === '/estoque' ? api + '?view=inventory' : api;
  const load = useCallback(async () => {
    const current = ++revision.current;
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      if (current === revision.current) {
        setData(body.data);
        setReadError('');
      }
    } catch (e) {
      if (current === revision.current) setReadError(String(e));
    }
  }, [endpoint]);
  const { save, busy, error: writeError, notice, setNotice, setError, sending } = useMovement(data, load);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const changes = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('brsteel-catalog-classification');
    if (changes) changes.onmessage = () => {
      if (!sending.current && !area && view !== 'Picking') void load();
    };
    const receipts = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('brsteel-pcp-acabados');
    if (receipts) receipts.onmessage = () => {
      if (!sending.current && !area && view !== 'Picking') void load();
    };
    const update = window.setInterval(() => {
      if (!document.hidden && !sending.current && !area && view !== 'Picking') void load();
    }, 300000);
    return () => {
      changes?.close();
      receipts?.close();
      window.clearInterval(update);
    };
  }, [load, area, view, sending]);
  const error = readError || writeError;

  const props = data && { data, sku, select, save };
  const [scope, setScope] = useState<string[]>();
  function go(next: string, value = '', code = '', codes?: string[], search?: string) {
    setScope(codes);
    setNotice('');
    setError('');
    const query = new URLSearchParams(params.toString());
    if (next === 'Detalhes') {
      if (search !== undefined) query.set('q', search);
      else if (query.has('sku')) query.set('q', query.get('sku')!);
      if (path === '/estoque') query.set('voltar', 'estoque');

      query.delete('area');
      query.delete('sku');
      query.set('lote', code);
      router.push('/estoque/lotes/detalhes?' + query);
      return;
    }
    if (detailPage && !next) {
      query.delete('area');
      query.delete('sku');
      router.replace('/estoque/lotes/detalhes?' + query);
      return;
    }
    if (query.get('tab') === 'acabados') query.delete('tab');
    if (!area && query.has('sku')) query.set('q', query.get('sku')!);
    if (next) query.set('area', next);
    else query.delete('area');
    if (value) query.set('sku', value);
    else query.delete('sku');
    if (code) query.set('lote', code);
    else query.delete('lote');

    window.history[next && !area ? 'pushState' : 'replaceState'](null, '', path + (query.size ? '?' + query : ''));
  }
  const matches = (...values: unknown[]) => !q || values.join(' ').toLowerCase().includes(q.toLowerCase());
  const products =
    area !== 'Custos'
      ? []
      : (data?.products.filter((p) => matches(p.name, p.sku, p.group, p.gtin, p.deposit)) ?? []);
  const lots = data?.lots.filter((l) => l.code === lot) ?? [];
  const events =
    area !== 'Histórico'
      ? []
      : (data?.events.filter((e) =>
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
        ) ?? []);
  const size = 30;

  const listSize = area === 'Custos' ? products.length : events.length;
  const list = area === 'Custos' || area === 'Histórico';
  const start = (page - 1) * size;
  const titles: Record<string, string> = {
    Detalhes: 'Detalhes do lote',
    Receber: 'Nova entrada',
    Cadastro: initial ? 'Editar produto' : 'Novo produto',
    Histórico: 'Histórico de movimentações',
    Custos: 'Custos por produto',
    Transferência: 'Transferência',
    Depósitos: 'Depósitos',
    Imprimir: 'Imprimir etiquetas',
  };
  const feedback = (
    <>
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
    </>
  );
  const available =
    data &&
    (area === 'Detalhes' ||
      area === 'Depósitos' ||
      (area === 'Receber' && (data.admin || data.canReceive)) ||
      (['Imprimir', 'Histórico'].includes(area) && data.manage) ||
      (['Cadastro', 'Custos', 'Transferência'].includes(area) && data.admin));
  const details = data && props && (
    <fieldset disabled={busy || !data.ledger} className="ops-page">
      <Button
        variant="link"
        className="px-0"
        onClick={() => {
          const q = new URLSearchParams(params);
          q.delete('lote');
          q.delete('area');
          const fromStock = q.get('voltar') === 'estoque';
          q.delete('voltar');
          router.push((fromStock ? '/estoque?' : '/estoque/lotes?') + q);
        }}
      >
        ← {params.get('voltar') === 'estoque' ? 'Estoque' : 'Lotes de estoque'}
      </Button>
      <h1 className="ops-title">Lote {lot}</h1>
      <section className="rounded-lg border bg-card p-5">
        {!lots.length && <p>Lote não encontrado.</p>}
        {lots.map((l) => (
          <div key={l.code} className="border-t py-3 text-sm">
            <div>
              <b>{l.sku}</b> · {l.code} · {l.remaining}/{l.quantity} un. ·{' '}
              {l.status === 'active' ? 'Ativo' : l.status === 'pending' ? 'Aguardando Bling' : 'Anulado'}{' '}
              {l.opNumber ? ' · OP ' + l.opNumber : ''}
            </div>
            <div className="my-3 space-y-2 rounded-md bg-muted p-4">
              <p>
                {date(l.created)} · {l.owner} · Dep. {l.deposit} · {l.document} {l.proof}{' '}
                {l.serial && ' · SN ' + l.serial}
              </p>
              {data.admin && (
                <>
                  <p>
                    Custo unitário {money(l.cost)}{' '}
                    {l.basis === 'bling' ? '(referência Bling)' : l.basis === 'manual' ? '(informado)' :
                      l.basis === 'production' ? (l.costing?.time ? '(produção, arredondado)' : '(consumo da OP, arredondado)') : ''}
                  </p>
                  {l.costing && <MaterialCostSummary cost={l.costing} lotCents={l.lotCents} />}
                  {l.automatic && !l.costing && <p>Sem registro de custo dos insumos na entrada.</p>}
                </>
              )}
              {data.manage && (
                <Button size="sm" variant="outline" onClick={() => go('Histórico', '', l.code)}>
                  Rastrear lote
                </Button>
              )}
              {data.manage && canPrintLot(l) && (
                <Button size="sm" className="ml-2" onClick={() => go('Imprimir', l.sku, l.code)}>
                  <Printer />
                  Etiquetas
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
                      void save({
                        action: 'count',
                        lot: l.code,
                        quantity: Number(f.get('count')),
                        document,
                      });
                  }}
                >
                  {l.status === 'active' && (
                    <Field name="count" label="Contagem física do lote" type="number" min={0} max={l.quantity} />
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
          </div>
        ))}
      </section>
    </fieldset>
  );
  const modal =
    !!data &&
    area !== 'Detalhes' &&
    area !== 'Imprimir' &&
    Object.hasOwn(titles, area) &&
    (view === 'Lotes' || view === 'Saldos');
  return (
    <DashboardLayout contentClassName="ops-shell text-foreground">
      <div className="ops-page">
        {!modal && area !== 'Imprimir' && feedback}
        {!data &&
          (!error ? (
            <p role="status">Consultando estoque…</p>
          ) : (
            <Button variant="outline" onClick={() => void load()}>
              <RefreshCw />
              Tentar novamente
            </Button>
          ))}
        {data && props && (
          <>
            {data.warnings
              .filter((w) => !data.preview || !w.startsWith('Cópia local'))
              .map((w) => (
                <p key={w} className="text-amber-800 text-sm" role="alert">
                  {w}
                </p>
              ))}
            <fieldset disabled={busy} className="min-w-0">
              {detailPage || area === 'Detalhes' ? (
                details
              ) : view === 'Picking' ? (
                data.canPick ? (
                  <Picking {...props} />
                ) : (
                  <p>Sem permissão para picking.</p>
                )
              ) : view === 'Etiquetas' ? (
                data.manage ? (
                  <OrderLabels {...props} feedback={feedback} open={() => go('Imprimir')} />
                ) : (
                  <p>Sem permissão para etiquetas.</p>
                )
              ) : (
                <Inventory {...props} lotsPage={view === 'Lotes'} refresh={load} go={go} />
              )}
            </fieldset>
            {area === 'Imprimir' && data.manage && (
              <Labels
                {...props}
                sku={initial}
                initialLot={lot}
                close={() => {
                  if (!busy) go('');
                }}
                scope={scope}
                feedback={feedback}
              />
            )}
            {modal && (
              <Dialog
                open
                onOpenChange={(open) => {
                  if (!open && !busy) go('');
                }}
              >
                <DialogContent className="max-h-[90dvh] w-[96vw] max-w-4xl overflow-y-auto bg-card grid-cols-[minmax(0,1fr)]">
                  <DialogTitle>{titles[area]}</DialogTitle>
                  <DialogDescription className="sr-only">
                    Operação de estoque de produtos acabados
                  </DialogDescription>
                  {feedback}
                  {!available ? (
                    <p>Operação indisponível para este perfil.</p>
                  ) : (
                    <fieldset disabled={busy || !data.ledger} className="min-w-0 space-y-4">
                      {area === 'Depósitos' && <Depots data={data} />}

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
                      {area === 'Custos' &&
                        data.admin &&
                        products.slice(start, start + size).map((p) => {
                          const rows = data.lots.filter((l) => l.sku === p.sku && l.status === 'active');
                          const known = rows.filter((l) => l.cost != null);
                          const picked = data.events
                            .filter(
                              (e) =>
                                e.action === 'pick' &&
                                !data.events.some((r) => r.ref === e.id && r.action === 'undo'),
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
                                    {l.basis === 'manual' ? 'informado' : l.basis === 'bling' ? 'Bling' : l.basis === 'production' ? (l.costing?.time ? 'custo de produção' : 'consumo da OP') : l.costing ? 'custo pendente' : ''}
                                  </p>
                                ))}
                              </div>
                              <div>
                                Picking acumulado antes de devoluções
                                <p>
                                  {picked.length && picked.every((l) => l.unitCost != null)
                                    ? money(picked.reduce((n, l) => n + (l.lineCents ?? Math.round(l.unitCost! * 100) * l.quantity), 0) / 100)
                                    : '—'}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      {area === 'Histórico' &&
                        events
                          .slice(start, start + size)
                          .map((event) => <History key={event.id} {...props} event={event} />)}
                      {list && (
                        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
                          {listSize ? listSize + ' registros' : 'Nenhum registro encontrado.'}
                          {listSize > size && (
                            <div className="flex gap-2">
                              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                                Anterior
                              </Button>
                              <Button
                                variant="outline"
                                disabled={start + size >= listSize}
                                onClick={() => setPage(page + 1)}
                              >
                                Próxima
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                      {area === 'Cadastro' && <Register {...props} />}
                      {area === 'Receber' && <Receiving {...props} />}
                      {area === 'Transferência' && <Transfer {...props} />}
                    </fieldset>
                  )}
                </DialogContent>
              </Dialog>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
