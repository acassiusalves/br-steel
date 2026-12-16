import { Button } from '@/components/ui-v2/button';
import { actionNames, type Movement } from '@/lib/finished/model';
import { date, money, Field, val, type Props } from './controls';
export function History({ event: e, data, save }: Props & { event: Movement }) {
  const refs = data.events.filter((r) => r.ref === e.id);
  return (
    <details className="border-t py-3 text-sm">
      <summary className="cursor-pointer">
        {date(e.at)} · <strong>{actionNames[e.action]}</strong> {e.order && ' · Pedido #' + e.order} ·{' '}
        {e.note} {refs.some((r) => r.action === 'undo') && ' · Estornado'}
      </summary>
      <p className="my-2 break-all text-muted-foreground">
        {e.actor} · {e.document} · {e.id}
      </p>
      {e.lines.map((l, i) => (
        <p key={i}>
          {l.volume && 'Vol. ' + l.volume + ' · '}
          {l.orderSku && l.orderSku !== l.sku
            ? (l.kit === false ? 'Vendido ' : 'Kit ') + l.orderSku + ' → '
            : ''}
          {l.sku} · {l.lot} · {l.quantity} un. · {l.owner} · Dep. {l.deposit}{' '}
          {data.admin && l.unitCost != null && (l.lineCents != null
            ? ' · Valor da linha ' + money(l.lineCents / 100)
            : ' · Unitário ' + money(l.unitCost))}
        </p>
      ))}
      {data.admin && (e.action === 'pick' || (e.action === 'receive' && e.totalCost != null)) && <p>Custo efetivo {money(e.totalCost)}</p>}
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
          <select
            name="lot"
            className="h-10 rounded-md border bg-background"
            aria-label="Lote para devolução"
          >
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
