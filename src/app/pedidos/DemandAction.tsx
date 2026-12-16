import { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
  DialogContent,
} from '@/components/ui-v2/dialog';
import { Button } from '@/components/ui-v2/button';
import { orderApi, type OrdersData, type OrderRow } from '@/lib/finished/orders';
import { field } from '../estoque/acabados/controls';
export function DemandAction({
  sku,
  data,
  from,
  to,
  amount,
  rows,
  done,
}: {
  sku: string;
  data: OrdersData;
  from: string;
  to: string;
  amount: number;
  rows: OrderRow[];
  done: (msg: string) => void;
}) {
  const [open, toggle] = useState(false),
    [busy, working] = useState(false),
    [error, warn] = useState('');
  const stock = data.availability[sku],
    missing = Math.floor(amount - stock.quantity - stock.open);
  if (!data.canCreateOP) return null;
  return (
    <div className="flex items-center gap-3">
      <span>{stock.open} un. em OP</span>
      {missing > 0 && (
        <Dialog
          open={open}
          onOpenChange={(v) => {
            if (!busy) {
              toggle(v);
              warn('');
            }
          }}
        >
          <DialogTrigger asChild>
            <Button size="sm" variant="outline">
              Gerar OP · {sku}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Ordem de produção · {sku}</DialogTitle>
            <DialogDescription>
              {amount} unidades pedidas, {stock.quantity} em lotes e {stock.open} em produção. Confira o saldo
              oficial do depósito {stock.deposit} e as OPs em aberto.
            </DialogDescription>
            <p className="text-sm max-h-32 overflow-auto">Pedidos {rows.map((r) => '#' + r.id).join(', ')}</p>
            <form
              className="space-y-4 text-sm"
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                const f = new FormData(e.currentTarget);
                working(true);
                warn('');
                try {
                  const r = await fetch(orderApi + '/production', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      version: data.version,
                      from,
                      to,
                      sku,
                      quantity: Number(f.get('pieces')),
                      urgent: f.has('urgent'),
                      open: stock.open,
                      targets: rows.map((r) => ({ id: r.id, revision: r.revision })),
                    }),
                  });
                  const body = await r.json();
                  if (!r.ok) throw new Error(body.error);
                  toggle(false);
                  done('OP #' + body.data.number + ' gerada para ' + sku + '.');
                } catch (e) {
                  warn(e instanceof Error ? e.message : 'Confira as OPs antes de repetir.');
                } finally {
                  working(false);
                }
              }}
            >
              <label className="block">
                Quantidade a produzir
                <input
                  className={field + ' mt-1'}
                  type="number"
                  name="pieces"
                  required
                  min={1}
                  max={missing}
                  defaultValue={missing}
                />
              </label>
              <label className="block">
                <input type="checkbox" name="urgent" /> Urgente
              </label>
              {error && (
                <p role="alert" className="text-red-700">
                  {error}
                </p>
              )}
              <Button disabled={busy}>Confirmar OP semanal</Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
