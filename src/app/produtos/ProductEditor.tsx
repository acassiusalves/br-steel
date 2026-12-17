import { useState } from 'react';
import { Button } from '@/components/ui-v2/button';
import { Card, CardContent } from '@/components/ui/card';
import { ArrowLeft } from 'lucide-react';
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
    <div className="ops-page">
      <header className="flex items-center gap-3">
        <Button variant="ghost" size="icon" aria-label="Voltar aos produtos" disabled={busy} onClick={close}>
          <ArrowLeft />
        </Button>
        <div>
          <h1 className="ops-title">{initial ? 'Editar produto' : 'Novo produto'}</h1>
          <p className="text-muted-foreground">Controle de lotes de produtos acabados e semiacabados</p>
        </div>
      </header>
      <Card>
        <CardContent className="pt-6">
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          <fieldset className="min-w-0" disabled={busy || !data.ledger}>
            <Register data={data} save={save} sku={sku} select={select} />
          </fieldset>
        </CardContent>
      </Card>
    </div>
  );
}
