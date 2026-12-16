import { useState } from 'react';
import { Dialog, DialogTitle, DialogContent, DialogDescription } from '@/components/ui-v2/dialog';
import { Button } from '@/components/ui-v2/button';
import { Input } from '@/components/ui-v2/input';
import { Plus, Trash2, Package, Search, Boxes } from 'lucide-react';
import {
  conflictingSize,
  type OrderLine,
  type OrderRow,
  type OrdersData,
  type Part,
} from '@/lib/finished/orders';
import { Register } from '../estoque/acabados/Receiving';
import { useMovement } from '../estoque/acabados/useMovement';
import { useOperations } from '../produtos/operational-catalog';
import { field } from '../estoque/acabados/controls';

function NewProduct({ line, onSaved }: { line: OrderLine; onSaved: () => Promise<void> }) {
  const { info, error } = useOperations('', '', 0);
  const [sku, select] = useState(line.sku);
  const movement = useMovement(info, onSaved);
  if (!info) return <p>{error || 'Carregando cadastro…'}</p>;
  return (
    <fieldset disabled={movement.busy}>
      <Register data={info} sku={sku} select={select} save={movement.save} />
      {movement.error && (
        <p role="alert" className="text-red-700">
          {movement.error}
        </p>
      )}
    </fieldset>
  );
}
export function Mapping({
  row,
  line,
  data,
  save,
  close,
  reload,
  busy,
  error,
}: {
  row: OrderRow;
  line: OrderLine;
  data: OrdersData;
  save: (value: unknown) => Promise<boolean>;
  close: () => void;
  reload: () => Promise<void>;
  busy: boolean;
  error: string;
}) {
  const initial = line.binding?.parts ?? line.suggestions ?? [];
  const [parts, setParts] = useState<Part[]>(initial);
  const [scope, setScope] = useState(line.binding?.scope ?? 'line');
  const [mode, modeChange] = useState<'link' | 'kit' | 'new'>(
    initial.length > 1 || initial[0]?.quantity > 1 ? 'kit' : 'link',
  );
  const [q, search] = useState('');
  const [review, confirm] = useState<'save' | 'remove'>();
  const kit = mode === 'kit';
  const candidates = data.products.filter((p) =>
    [p.sku, p.name].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  );
  const wrongSize =
    !kit &&
    parts.some((p) => conflictingSize(line.name, data.products.find((t) => t.sku === p.sku)?.name ?? ''));
  const blocked =
    wrongSize ||
    !parts.length ||
    parts.some(
      (p) =>
        !Number.isSafeInteger(p.quantity) || p.quantity < 1 || !data.products.some((t) => t.sku === p.sku),
    );
  const chosen = parts.map((p) => p.quantity + ' × ' + p.sku).join(' + ');
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{review ? 'Confirmar vínculo' : 'Vincular produto'}</DialogTitle>
        <DialogDescription>
          Pedido #{row.id} · {row.store} · {line.quantity} × {line.sku || 'Sem SKU'} — {line.name}
        </DialogDescription>
        {review ? (
          <div className="grid gap-4 text-sm">
            <p className="rounded-xl border bg-muted p-4">
              {review === 'remove' ? 'Remover o vínculo com ' : 'Separar por unidade vendida '}
              <strong>
                {review === 'remove' ? line.binding?.parts.map((p) => p.sku).join(', ') : chosen}
              </strong>
            </p>
            <p>
              {scope === 'store'
                ? 'A alteração vale para pedidos em aberto e futuros com o mesmo SKU, loja e identificação de produto do Bling.'
                : 'A alteração vale apenas para esta linha deste pedido.'}{' '}
              As conferências concluídas permanecem no histórico.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => confirm(undefined)}>
                Voltar
              </Button>
              <Button
                disabled={busy}
                onClick={async () => {
                  if (
                    await save({
                      action: 'bind',
                      order: { id: row.id, revision: row.revision },
                      line: line.id,
                      scope,
                      parts: review === 'remove' ? [] : parts,
                    })
                  )
                    close();
                }}
              >
                Confirmar {review === 'remove' ? 'remoção' : 'vínculo'}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {(['link', 'kit', 'new'] as const).map((k) => (
                <Button
                  key={k}
                  size="sm"
                  variant={mode === k ? 'default' : 'outline'}
                  onClick={() => {
                    if (k !== mode) {
                      modeChange(k);
                      setParts([]);
                    }
                  }}
                >
                  {k === 'link'
                    ? 'Vincular existente'
                    : k === 'kit'
                      ? 'Montar kit manual'
                      : 'Cadastrar produto'}
                </Button>
              ))}
            </div>
            {mode === 'new' ? (
              <NewProduct
                line={line}
                onSaved={async () => {
                  await reload();
                  close();
                }}
              />
            ) : (
              <>
                {line.suggestions && !line.binding && (
                  <p className="text-xs text-amber-800">
                    Sugestão do cadastro comercial. Confira a medida e a variação do produto físico.
                  </p>
                )}
                <div className="relative">
                  <Search size={16} className="absolute left-3 top-3 text-slate-400" />
                  <Input
                    className="pl-9"
                    aria-label="Buscar produto pai"
                    placeholder="Pesquisar produto acabado por nome ou SKU"
                    value={q}
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
                <div className="max-h-48 overflow-auto divide-y rounded-lg border">
                  {candidates.slice(0, 75).map((p) => (
                    <button
                      key={p.sku}
                      type="button"
                      className="w-full flex items-center gap-3 px-3 py-2 text-sm text-left hover:bg-muted disabled:bg-accent"
                      disabled={parts.some((t) => t.sku === p.sku)}
                      onClick={() => setParts([...(kit ? parts : []), { sku: p.sku, quantity: 1 }])}
                    >
                      <Package size={17} className="shrink-0" />
                      <span className="flex-1">
                        {p.name}
                        <small className="block text-slate-500">
                          {p.sku} · {p.owner} · Dep. {p.deposit}
                        </small>
                      </span>
                      <Plus size={16} />
                    </button>
                  ))}
                  {!candidates.length && <p className="p-4 text-sm">Nenhum acabado encontrado.</p>}
                </div>
                {parts.map((p) => (
                  <div key={p.sku} className="flex gap-3 items-center text-sm">
                    <Boxes size={16} />
                    <strong className="flex-1">{p.sku}</strong>
                    {kit && (
                      <Input
                        aria-label={'Quantidade de ' + p.sku}
                        type="number"
                        min={1}
                        max={10000}
                        value={p.quantity || ''}
                        className="w-20"
                        onChange={(e) =>
                          setParts(
                            parts.map((x) => (x === p ? { ...x, quantity: Number(e.target.value) } : x)),
                          )
                        }
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={'Remover ' + p.sku}
                      onClick={() => setParts(parts.filter((x) => x !== p))}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                ))}
                {wrongSize && (
                  <p role="alert" className="text-sm text-red-700">
                    Medidas em milímetros divergentes. Confira o produto físico.
                  </p>
                )}
                <label className="text-sm">
                  Aplicar vínculo
                  <select
                    className={field}
                    value={scope}
                    disabled={!!line.binding}
                    onChange={(e) => setScope(e.target.value as 'line' | 'store')}
                  >
                    <option value="line">Somente este item do pedido</option>
                    {line.sku && (
                      <option value="store">Este SKU nesta loja, inclusive nos próximos pedidos</option>
                    )}
                  </select>
                </label>
                <div className="flex justify-end gap-2">
                  {line.binding && (
                    <Button variant="outline" onClick={() => confirm('remove')}>
                      Desvincular
                    </Button>
                  )}
                  <Button
                    disabled={blocked || (kit && parts.length === 1 && parts[0]?.quantity === 1)}
                    onClick={() => confirm('save')}
                  >
                    Revisar vínculo
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
