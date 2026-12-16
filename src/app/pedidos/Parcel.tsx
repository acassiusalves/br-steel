import { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogTrigger,
  DialogDescription,
} from '@/components/ui-v2/dialog';
import { Button } from '@/components/ui-v2/button';
import { type OrderRow } from '@/lib/finished/orders';
import { field } from '../estoque/acabados/controls';
export function Parcel({
  rows,
  save,
  busy,
  error,
}: {
  rows: OrderRow[];
  save: (value: unknown) => Promise<boolean>;
  busy: boolean;
  error: string;
}) {
  const [open, toggle] = useState(false);
  const remove = rows.every((r) => r.manualPack && r.pack === rows[0].pack);
  if (rows.length < 2 || (!remove && rows.some((r) => r.picked || r.pack))) return null;
  const action = remove ? 'Desagrupar' : 'Agrupar envio';
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) toggle(v);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {action}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{action}</DialogTitle>
        <DialogDescription>
          Pedidos {rows.map((r) => '#' + r.id).join(', ')}. A leitura do código abre a fila do pacote. A
          conferência e a baixa são individuais.
        </DialogDescription>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            if (
              await save({
                action: 'parcel',
                orders: rows.map((r) => ({ id: r.id, revision: r.revision })),
                code: remove ? '' : f.get('code'),
              })
            )
              toggle(false);
          }}
        >
          {remove ? (
            <strong>{rows[0].pack}</strong>
          ) : (
            <label className="text-sm">
              Código da etiqueta ou pacote da loja
              <input
                className={field}
                name="code"
                placeholder="Código único do envio"
                required
                minLength={5}
                maxLength={64}
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          <Button disabled={busy}>{remove ? 'Remover agrupamento' : 'Confirmar agrupamento'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
