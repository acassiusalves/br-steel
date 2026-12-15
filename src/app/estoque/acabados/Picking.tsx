import { History } from './History';
import { ClipboardCheck, PackageOpen, Search, Timer, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { matchScan, type Needed } from '@/lib/finished/model';
import { api, field, val, type Props } from './controls';

export function Picking(props: Props) {
  const { data, save } = props;
  const [order, setOrder] = useState<{ order: string; needs: Needed[] }>();
  const [volume, setVolume] = useState(1);
  const [scans, setScans] = useState<{ volume: number; code: string; quantity: number; sku: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const remaining = (sku: string) =>
    (order?.needs ?? []).reduce((sum, n) => sum + (n.sku === sku ? n.quantity : 0), 0) -
    scans.reduce((sum, n) => sum + (n.sku === sku ? n.quantity : 0), 0);

  const [delay, setDelay] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [query, search] = useState('');
  const [lot, look] = useState('');
  const finish = useRef<HTMLButtonElement>(null);
  const complete = !!order?.needs.length && order.needs.every((n) => remaining(n.sku) === 0);
  const read = scans.reduce((sum, n) => sum + n.quantity, 0);
  const total = order?.needs.reduce((sum, n) => sum + n.quantity, 0) ?? 0;
  const history = data.events.filter(
    (e) =>
      e.action === 'pick' &&
      [e.order, e.note, e.actor, ...e.lines.flatMap((l) => [l.sku, l.lot])]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const matches = lot.trim()
    ? data.lots
        .filter((l) => [l.sku, l.serial, l.code].some((s) => s?.toLowerCase().includes(lot.trim().toLowerCase())))
        .slice(0, 12)
    : [];
  useEffect(() => {
    setCountdown(complete && delay ? delay : null);
  }, [complete, delay]);
  useEffect(() => {
    if (!complete || countdown === null) return;
    function cancel() {
      if (document.hidden) {
        setCountdown(null);
        setDelay(0);
      }
    }
    document.addEventListener('visibilitychange', cancel);
    const timer = window.setTimeout(() => {
      if (document.hidden) cancel();
      else if (countdown <= 1) finish.current?.click();
      else setCountdown(countdown - 1);
    }, 1000);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [complete, countdown]);
  async function load(code: string) {
    setBusy(true);
    setError('');
    try {
      const r = await fetch(api + '?order=' + encodeURIComponent(code), { cache: 'no-store' });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error);
      setVolume(1);
      setOrder(body);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-8 sm:px-4">
      <div>
        <h1 className="ops-title">Picking de Estoque</h1>
        <p className="text-muted-foreground">
          Registre a saída de produtos informando primeiro o pedido de venda.
        </p>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-3 xl:gap-8">
        <section className="ops-panel p-5 xl:p-6 space-y-5">
          <div>
            <div className="ops-row">
              <h2 className="font-semibold text-xl tracking-tight">Registrar Saída</h2>
              <label className="flex gap-1 items-center text-muted-foreground">
                <Timer size={16} />
                <select
                  className="border h-8 rounded-md text-xs px-2"
                  aria-label="Finalização automática"
                  value={delay}
                  onChange={(e) => setDelay(Number(e.target.value))}
                >
                  {[0, 3, 5, 10, 15, 20].map((t) => (
                    <option key={t} value={t}>
                      {t ? t + 's' : 'Manual'}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Busque o pedido e depois leia as etiquetas dos produtos.
            </p>
          </div>
          {!order ? (
            <>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void load(val(new FormData(e.currentTarget), 'number'));
                }}
              >
                <label className="grid gap-2 text-sm font-medium">
                  Pedido
                  <input
                    className={field}
                    required
                    name="number"
                    placeholder="Número do pedido ou #ID"
                    autoFocus
                  />
                </label>
                <Button className="w-full" disabled={busy}>
                  <Search />
                  {busy ? 'Buscando…' : 'Buscar pedido'}
                </Button>
              </form>
              {data.preview?.orders.length ? (
                <div>
                  <p className="text-xs mb-2 text-muted-foreground">Pedidos de teste</p>
                  <div className="flex flex-wrap gap-1">
                    {data.preview.orders.map((id) => (
                      <Button key={id} size="sm" variant="outline" disabled={busy} onClick={() => void load(id)}>
                        #{id}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
              <label className="grid gap-2 text-sm font-medium">
                Produto
                <Input disabled placeholder="Bipe o produto" />
              </label>
            </>
          ) : (
            <>
              <div className="ops-row">
                <strong>Pedido #{order.order}</strong>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDelay(0);
                    setOrder(undefined);
                    setScans([]);
                    setError('');
                  }}
                >
                  Trocar pedido
                </Button>
              </div>
              <form
                className="grid grid-cols-2 gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setError('');
                  setCountdown(null);
                  const f = new FormData(e.currentTarget),
                    code = val(f, 'scan'),
                    quantity = Number(f.get('quantity'));
                  const match = matchScan(code, data.products, data.lots);
                  if (!match || quantity > remaining(match.sku)) {
                    setError('Confira o código e a quantidade pendente no pedido.');
                    return;
                  }
                  const lot = data.lots.find((l) => l.code === match.lot);
                  if (
                    lot &&
                    quantity +
                      scans
                        .filter((s) => matchScan(s.code, data.products, data.lots)?.lot === lot.code)
                        .reduce((n, s) => n + s.quantity, 0) >
                      lot.remaining
                  ) {
                    setError('Saldo do lote insuficiente ou peça repetida.');
                    return;
                  }
                  setScans([...scans, { volume, code, quantity, sku: match.sku }]);
                  e.currentTarget.reset();
                  e.currentTarget.querySelector('input')?.focus();
                }}
              >
                <label className="grid col-span-2 gap-1 text-sm">
                  SKU, GTIN, lote ou serial
                  <input placeholder="Bipe o produto" name="scan" className={field} required autoFocus />
                </label>
                <label className="grid min-w-0 gap-1 text-sm">
                  Volume
                  <input
                    className={field}
                    type="number"
                    min={1}
                    max={1000000}
                    value={volume || ''}
                    required
                    onChange={(e) => setVolume(Number(e.target.value))}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-sm">
                  Unidades
                  <input name="quantity" type="number" className={field} min={1} defaultValue={1} required />
                </label>
                <Button className="col-span-2">Conferir</Button>
              </form>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <details
            className="border-t pt-4 text-sm"
            onToggle={(e) => {
              if (e.currentTarget.open) setDelay(0);
            }}
          >
            <summary className="cursor-pointer font-medium text-primary">Consultar lote</summary>
            <Input
              className="my-3"
              placeholder="SKU, SN ou lote"
              value={lot}
              onChange={(e) => look(e.target.value)}
            />
            {matches.map((l) => (
              <p key={l.code} className="border-t py-2 break-words">
                {l.sku} · {l.code} · {l.status === 'active' ? l.remaining + ' un.' : 'Indisponível'}
              </p>
            ))}
            {lot && !matches.length && <p>Nenhum lote encontrado.</p>}
          </details>
          <p className="text-xs text-muted-foreground">
            SKU e GTIN usam o lote mais antigo. A saída fica registrada apenas no BR Steel.
          </p>
        </section>
        <section className="ops-panel p-5 xl:p-6 space-y-4">
          <h2 className="font-semibold text-xl tracking-tight">Conferência do Pedido</h2>
          {order ? (
            <>
              <p className="text-sm text-muted-foreground">
                Pedido #{order.order} · {read} de {total} unidades
              </p>{' '}
              {Array.from(new Set(order.needs.map((n) => n.sku))).map((sku) => {
                const lines = order.needs.filter((n) => n.sku === sku);
                const qty = lines.reduce((n, r) => n + r.quantity, 0);
                return (
                  <div key={sku} className="rounded-lg border p-4 text-sm">
                    <div className="flex justify-between">
                      <strong>{sku}</strong>
                      <span>
                        {qty - remaining(sku)} / {qty}
                      </span>
                    </div>
                    <p>
                      {lines
                        .map((n) =>
                          n.orderSku === sku
                            ? data.products.find((p) => p.sku === sku)?.name
                            : 'Kit ' + n.orderSku + ' × ' + n.quantity,
                        )
                        .join(' · ')}
                    </p>
                    <progress className="w-full accent-emerald-600" value={qty - remaining(sku)} max={qty} />
                  </div>
                );
              })}
            </>
          ) : (
            <div className="grid place-items-center text-center gap-3 py-14 text-sm text-muted-foreground">
              <ClipboardCheck size={40} strokeWidth={1.4} />
              Busque um pedido para conferir os itens.
            </div>
          )}
        </section>
        <section className="ops-panel p-5 xl:p-6 space-y-4">
          <div className="ops-row">
            <h2 className="font-semibold text-xl tracking-tight">Produtos Lidos</h2>
            <span className="text-sm text-muted-foreground">
              {read} / {total}
            </span>
          </div>
          {!scans.length ? (
            <div className="grid place-items-center text-center gap-3 py-14 text-sm text-muted-foreground">
              <PackageOpen size={40} strokeWidth={1.4} />
              Nenhum produto lido.
            </div>
          ) : (
            scans.map((s, i) => (
              <div key={i} className="ops-row text-sm border-t pt-2">
                <div className="break-all">
                  <strong>
                    {s.sku} × {s.quantity}
                  </strong>
                  <p>
                    Vol. {s.volume} · {s.code}
                  </p>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={'Remover ' + s.code}
                  onClick={() => setScans(scans.filter((_, idx) => idx !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))
          )}
          {countdown !== null && (
            <Button variant="outline" onClick={() => setDelay(0)}>
              Cancelar finalização em {countdown}s
            </Button>
          )}
          {order && (
            <>
              {' '}
              <Button
                ref={finish}
                className="w-full"
                disabled={!complete || !data.ledger || busy}
                onClick={async () => {
                  setCountdown(null);
                  setDelay(0);
                  const ok = await save({
                    action: 'pick',
                    order: order.order,
                    scans: scans.map(({ code, quantity, volume }) => ({ code, quantity, volume })),
                  });
                  if (ok) {
                    setOrder(undefined);
                    setScans([]);
                    setError('');
                  }
                }}
              >
                Finalizar conferência
              </Button>
            </>
          )}
        </section>
      </div>
      <section className="ops-panel p-6">
        <div className="ops-row mb-4">
          <h2 className="text-xl font-semibold">Histórico de picking</h2>
          <Input
            className="sm:w-80"
            placeholder="Buscar pedido, produto, lote ou operador"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        {history.map((event) => (
          <History key={event.id} event={event} {...props} />
        ))}
        {!history.length && <p className="text-sm text-muted-foreground">Nenhuma saída encontrada.</p>}
      </section>
    </div>
  );
}
