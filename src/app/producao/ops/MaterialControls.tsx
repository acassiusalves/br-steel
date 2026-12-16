'use client';

import { useState } from 'react';
import { MaterialCostSummary } from '@/components/production/MaterialCostSummary';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { notifySupplyChange } from '@/app/insumos/mirror';
import { fetchOperation } from '@/lib/operation-client';
import type { MaterialAction, MaterialControl } from '@/lib/pcp/material-release';

const qty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 8 });
const labels = {
  price: 'Informar custo', release: 'Liberar OP e reservar', consume: 'Registrar consumo', settle: 'Finalizar consumo',
  undo: 'Desfazer reserva', reconcile: 'Confirmar conferência', retry: 'Retomar baixa',
};
const past: Record<MaterialAction, string> = {
  price: 'Custo informado', release: 'Reserva feita', consume: 'Consumo registrado', settle: 'Consumo finalizado',
  undo: 'Reserva desfeita', reconcile: 'Espelho conferido', cancel: 'Saldo liberado no encerramento',
};

export function MaterialControls({ order, refresh }: { order: MaterialControl; refresh: () => void }) {
  const { user } = useAuth();
  const { state } = order;
  const [action, select] = useState<keyof typeof labels>();
  const [sku, pick] = useState('');
  const [quantity, enter] = useState('');
  const [note, explain] = useState('');
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const open = ['a_produzir', 'produzindo'].includes(order.status);
  const active = state?.phase === 'released';
  const line = state?.lines.find(l => l.sku === sku);
  const amount = Number(quantity.replace(',', '.'));
  const needsNote = action === 'price' || action === 'reconcile' || (action === 'settle' && state?.lines.some(l => !l.consumed)) ||
    (action === 'consume' && line && amount > line.reserved);
  const choose = (value?: keyof typeof labels, item = '') => {
    select(value); pick(item); enter(''); explain(''); fail('');
  };
  const submit = async () => {
    if (busy || !action) return;
    wait(true); fail('');
    try {
      await fetchOperation('/api/operations/production-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'changeMaterials', data: { id: order.id, revision: state?.revision ?? null,
          action, sku: sku || undefined, unitCost: action === 'price' ? amount : undefined, quantity: action === 'consume' ? amount : undefined, note: note.trim() || undefined } }),
      });
      notifySupplyChange();
      refresh();
    } catch (e) { fail(e instanceof Error ? e.message : 'Confira a OP antes de repetir.'); }
    finally { wait(false); }
  };
  if (order.costing?.plan && !order.costing.plan.items.length) return <div className="space-y-2">
    <h4 className="text-sm font-semibold">OP {String(order.number).padStart(7, '0')} · {order.sku}</h4>
    <MaterialCostSummary cost={order.costing} preview={open} />
  </div>;
  if (!open && !state) return null;
  return (
    <section className="space-y-3 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">OP {String(order.number).padStart(7, '0')} · {order.sku}</h4>
        <span className="text-muted-foreground">{state?.pending ? 'Baixa pendente' : active ? 'Liberada' :
          state?.phase === 'settled' ? 'Consumo finalizado' : !open ? 'Encerrada' : 'Aguardando liberação'}</span>
      </div>
      {state && state.phase !== 'returned' && state.lines.map(l => (
        <div key={l.sku} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <div>
            <p className="font-medium">{l.name} · {l.sku}</p>
            <p className="text-xs text-muted-foreground">{l.source === 'local' ? 'Local' : 'Bling'} · Previsto {qty(l.planned)} · Reservado {qty(l.reserved)} · Consumido {qty(l.consumed)} {l.unit}</p>
            {l.pendingMirror > 0 && <p className="text-xs text-amber-700">{qty(l.pendingMirror)} {l.unit} a conferir no espelho do Bling</p>}
          </div>
          {!action && !state.pending && <div className="flex flex-wrap gap-2">
            {l.pendingMirror > 0 && user?.role === 'Administrador' && <Button variant="outline" size="sm"
              aria-label={'Conferir espelho de ' + l.sku} onClick={() => choose('reconcile', l.sku)}>Conferir espelho</Button>}
            {open && user?.role === 'Administrador' && order.costing?.items.some(i => i.sku === l.sku && i.unitCost == null) &&
              <Button size="sm" variant="outline" aria-label={'Informar custo de ' + l.sku}
                onClick={() => choose('price', l.sku)}>Informar custo</Button>}
            {open && active && <Button size="sm" variant="outline" aria-label={'Registrar consumo de ' + l.sku}
              onClick={() => choose('consume', l.sku)}>Registrar consumo</Button>}
          </div>}
        </div>
      ))}
      {order.costing && (order.costing.plan || (state && state.phase !== 'returned' &&
        (order.costing.items.length > 0 || state.phase === 'settled'))) &&
        <MaterialCostSummary cost={order.costing} preview={open} />}
      {!action && open && <div className="flex flex-wrap gap-2">
        {state?.pending ? <Button size="sm" onClick={() => choose('retry')}>Retomar baixa</Button> :
          !state || state.phase === 'returned' ? <Button size="sm" onClick={() => choose('release')}>Liberar OP e reservar</Button> :
          active && <>
            <Button size="sm" onClick={() => choose('settle')}>Finalizar consumo</Button>
            {order.status === 'a_produzir' && !state.lines.some(l => l.consumed) &&
              <Button size="sm" variant="outline" onClick={() => choose('undo')}>Desfazer reserva</Button>}
          </>}
      </div>}
      {action && <fieldset disabled={busy} className="space-y-3 rounded-md bg-muted/50 p-3">
        <legend className="sr-only">{labels[action]}</legend>
        {action === 'release' && <p>Reservar todos os insumos desta OP? A reserva exige saldo livre e não dá baixa.</p>}
        {action === 'undo' && <p>Devolver a reserva ao saldo livre e retirar a liberação desta OP?</p>}
        {action === 'retry' && <p>Retomar a baixa de {state?.pending?.quantity} de {state?.pending?.sku} com a mesma referência?</p>}
        {action === 'settle' && <p>Confira os consumos acima. A confirmação libera toda sobra e encerra os lançamentos desta OP.</p>}
        {action === 'reconcile' && line && <p>Confirme apenas se o saldo físico do Bling já reflete a baixa de {qty(line.pendingMirror)} {line.unit} de {sku}. A conferência remove o desconto interno.</p>}
        {action === 'price' && line && <>
          <label className="block space-y-1"><span>Custo por {line.unit} em R$ · {sku}</span>
            <Input type="number" min="0.00000001" step="any" className="max-w-48 bg-background" value={quantity}
              onChange={e => enter(e.target.value)} /></label>
          <p className="text-xs">Aplica o preço somente às baixas sem custo já registradas para este insumo nesta OP. Informe a origem do valor.</p>
        </>}
        {action === 'consume' && line && <>
          <label className="block space-y-1"><span>Consumo desta vez · {sku} ({line.unit})</span>
            <Input type="number" className="max-w-48 bg-background" min="0.00000001" step="any" value={quantity}
              onChange={e => enter(e.target.value)} /></label>
          <p className="text-xs">{line.source === 'local' ? 'A quantidade será baixada do estoque local.' :
            'O consumo reduz o disponível no BR Steel até a conferência. Nada será enviado ao Bling.'}</p>
        </>}
        {['consume','settle','reconcile','price'].includes(action) && <Input className="bg-background" maxLength={300}
          aria-label="Observação do consumo" placeholder={action === 'price' ? 'Referência do preço informado' : action === 'reconcile' ? 'Referência da baixa já conferida' :
            needsNote ? 'Justifique a diferença ou a ausência de consumo' : 'Observação opcional'}
          value={note} onChange={e => explain(e.target.value)} />}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={submit} disabled={busy || (!!needsNote && !note.trim()) ||
            ((action === 'consume' || action === 'price') && (!(amount > 0) || !Number.isFinite(amount)))}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar</Button>
          <Button size="sm" variant="outline" onClick={() => choose()}>Cancelar</Button>
        </div>
        {error && <p className="text-destructive" role="alert">{error} Atualize a consulta para verificar o estado da OP.</p>}
      </fieldset>}
      {state && <details><summary className="cursor-pointer text-xs text-muted-foreground">Histórico de insumos ({state.events.length})</summary>
        {state.events.map((event,i) => <p key={i} className="mt-2 text-xs">{new Date(event.at).toLocaleString('pt-BR')} · {past[event.action]}
          {event.sku && ' · ' + event.sku} {event.quantity != null && qty(event.quantity)} {event.unitCost != null && ' · R$ ' + qty(event.unitCost) + ' por unidade · '}{event.note}</p>)}
      </details>}
    </section>
  );
}
