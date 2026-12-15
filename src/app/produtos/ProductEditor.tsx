import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Overview } from '@/lib/finished/model';
import { Register } from '../estoque/acabados/Receiving';
import { useMovement } from '../estoque/acabados/useMovement';

export function ProductEditor({
  data,
  initial,
  close,
  refresh,
}: {
  data: Overview;
  initial: string;
  close: () => void;
  refresh: () => void;
}) {
  const [sku, select] = useState(initial);
  const { busy, error, save } = useMovement(data, () => {
    refresh();
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="w-[96vw] max-w-4xl grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-auto bg-card">
        <DialogTitle>{initial ? 'Editar produto' : 'Novo produto'}</DialogTitle>
        <DialogDescription>Cadastro interno de produtos acabados</DialogDescription>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        <fieldset className="min-w-0" disabled={busy || !data.ledger}>
          <Register data={data} save={save} sku={sku} select={select} />
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
