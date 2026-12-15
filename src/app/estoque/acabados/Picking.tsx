import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { matchScan, type Needed } from '@/lib/finished/model';
import { api, field, val, type Props } from './controls';

export function Picking({ data, save }: Props) {
  const [order, setOrder] = useState<{ order: string; needs: Needed[] }>();
  const [volume, setVolume] = useState(1);
  const [scans, setScans] = useState<{ volume: number; code: string; quantity: number; sku: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const remaining = (sku: string) =>
    (order?.needs ?? []).reduce((sum, n) => sum + (n.sku === sku ? n.quantity : 0), 0) -
    scans.reduce((sum, n) => sum + (n.sku === sku ? n.quantity : 0), 0);
  return (
    <div className="space-y-4">
      <h3 className="font-semibold">Separação por pedido</h3>
      {!order ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              const code = val(new FormData(e.currentTarget), 'number');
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
          }}
        >
          <label className="grid flex-1 gap-1 text-sm">
            Número do pedido ou #ID
            <input className={field} name="number" required placeholder="Bipe ou digite o pedido" />
          </label>
          <Button disabled={busy}>Consultar pedido</Button>
        </form>
      ) : (
        <>
          <div className="flex justify-between">
            <strong>Pedido #{order.order}</strong>
            <Button
              variant="outline"
              onClick={() => {
                setOrder(undefined);
                setScans([]);
                setError('');
              }}
            >
              Trocar pedido
            </Button>
          </div>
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
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError('');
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
            <label className="grid flex-1 gap-1 text-sm">
              SKU, GTIN, lote ou serial
              <input name="scan" className={field} required autoFocus />
            </label>
            <label className="grid w-24 gap-1 text-sm">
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
            <label className="grid w-24 gap-1 text-sm">
              Unidades
              <input name="quantity" type="number" className={field} min={1} defaultValue={1} required />
            </label>
            <Button variant="outline">Conferir</Button>
          </form>
          <p className="text-sm text-muted-foreground">
            SKU e GTIN usam os lotes mais antigos. Leia a etiqueta do lote para assegurar a origem exata. O picking
            não envia saídas ao Bling.
          </p>
          {scans.map((s, i) => (
            <div className="flex items-center justify-between border-b py-1 text-sm" key={i}>
              Vol. {s.volume} · {s.sku} · {s.code} × {s.quantity}
              <Button variant="ghost" onClick={() => setScans(scans.filter((_, idx) => idx !== i))}>
                Remover
              </Button>
            </div>
          ))}
          <Button
            disabled={order.needs.some((n) => remaining(n.sku) !== 0)}
            onClick={async () => {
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
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
