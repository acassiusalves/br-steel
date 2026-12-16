import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui-v2/dialog';
import { Button } from '@/components/ui-v2/button';
import { type Workflow } from '@/lib/finished/orders';
import { field } from '../estoque/acabados/controls';
export function Flow({
  value,
  save,
  busy,
  error,
}: {
  value: Workflow;
  save: (v: unknown) => Promise<boolean>;
  busy: boolean;
  error: string;
}) {
  const [open, toggle] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) toggle(v);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Settings2 size={15} />
          Fluxo
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Fluxo de pedidos</DialogTitle>
        <DialogDescription>
          As regras valem para os pedidos em aberto. Ao salvar uma nova versão, as etapas personalizadas
          precisam ser confirmadas novamente.
        </DialogDescription>
        <form
          className="space-y-4 text-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const list = (k: string) =>
              String(f.get(k) || '')
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
            if (
              await save({
                action: 'flow',
                flow: {
                  steps: list('steps'),
                  hold: list('hold'),
                  sheet: f.has('sheet'),
                  separate: f.has('separate'),
                },
              })
            )
              toggle(false);
          }}
        >
          <label className="block">
            <input type="checkbox" name="separate" defaultChecked={value.separate} /> Exigir início da
            separação
          </label>
          <label className="block">
            Etapas antes do picking, uma por linha (até 8)
            <textarea
              name="steps"
              defaultValue={value.steps.join('\n')}
              placeholder="Revisão de acabamento"
              className={field + ' mt-1 h-24'}
            />
          </label>
          <label className="block">
            <input type="checkbox" name="sheet" defaultChecked={value.sheet} /> Exigir documento de separação
            antes da conferência
          </label>
          <label className="block">
            Situações do Bling que bloqueiam a separação, uma por linha
            <textarea
              name="hold"
              defaultValue={value.hold.join('\n')}
              placeholder="Aguardando pagamento"
              className={field + ' mt-1 h-16'}
            />
          </label>
          <p className="text-xs text-slate-500">
            Conferência e liberação continuam obrigatórias. Pedidos cancelados, enviados ou finalizados
            permanecem bloqueados.
          </p>
          {error && <p role="alert">{error}</p>}
          <Button disabled={busy}>Salvar fluxo</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
