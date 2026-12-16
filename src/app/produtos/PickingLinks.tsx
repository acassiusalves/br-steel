'use client';
import { useCallback, useEffect, useState } from 'react';
import { Boxes, Search } from 'lucide-react';
import { Button } from '@/components/ui-v2/button';
import { Input } from '@/components/ui-v2/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui-v2/dialog';
import { monthRange, orderApi, type OrderRow, type OrderLine, type OrdersData } from '@/lib/finished/orders';
import { Mapping } from '../pedidos/Mapping';
import { signalOrders } from '../pedidos/updates';

export function PickingLinks() {
  const [open, toggle] = useState(false);
  const [dates, range] = useState(monthRange);
  const [q, search] = useState('');
  const [tab, view] = useState('Todos');
  const [data, set] = useState<OrdersData>();
  const [busy, working] = useState(false);
  const [error, warn] = useState('');
  const [edit, choose] = useState<{ row: OrderRow; line: OrderLine }>();
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch(orderApi + '?' + new URLSearchParams(dates), { cache: 'no-store', signal });
        const body = await res.json();
        if (!res.ok || !body.data?.manage)
          throw new Error(body.error || 'Acesso a Produtos, Vendas e Estoque necessário.');
        if (!signal?.aborted) {
          set(body.data);
          warn('');
        }
      } catch (e) {
        if (!signal?.aborted) {
          set(undefined);
          warn(e instanceof Error ? e.message : 'Falha ao consultar vínculos.');
        }
      }
    },
    [dates],
  );
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    set(undefined);
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [open, load]);
  async function save(change: unknown) {
    if (!data || busy) return false;
    working(true);
    warn('');
    try {
      const res = await fetch(orderApi, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: crypto.randomUUID(), version: data.version, change }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      signalOrders();
      await load();
      return true;
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Revise o vínculo.');
      return false;
    } finally {
      working(false);
    }
  }
  const rows = (data?.rows ?? [])
    .filter((o) => !o.picked && !o.cancelled && !o.fulfillment)
    .flatMap((row) =>
      row.lines.filter((l) => l.editable || l.needs.some((n) => n.kit)).map((line) => ({ row, line })),
    );
  const visible = rows.filter(
    ({ line: l, row: r }) =>
      (tab === 'Todos' ||
        (tab === 'Pendentes'
          ? !!l.error
          : tab === 'Kits'
            ? l.needs.some((n) => n.kit) ||
              l.suggestions?.some((p) => p.quantity > 1) ||
              Number(l.suggestions?.length) > 1
            : !!l.binding)) &&
      [r.store, r.id, l.name, l.sku, ...(l.binding?.parts ?? l.suggestions ?? l.needs).map((p) => p.sku)]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogTrigger asChild>
          <Button variant="outline">
            <Boxes />
            SKU pai e kits
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-4xl max-h-[88dvh] overflow-y-auto">
          <DialogTitle>SKU pai e kits do picking</DialogTitle>
          <DialogDescription>
            Itens em aberto por loja e pedido. Confira a variação antes de aplicar uma sugestão comercial. O
            custo do anúncio permanece separado.
          </DialogDescription>
          <div className="flex gap-2 flex-wrap">
            <div className="relative flex-1 min-w-52">
              <Search size={15} className="absolute top-3 left-3" />
              <Input
                aria-label="Buscar vínculo"
                placeholder="SKU, produto, loja ou pedido"
                className="pl-9"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            {(['from', 'to'] as const).map((k) => (
              <Input
                type="date"
                className="w-40"
                key={k}
                aria-label={k === 'from' ? 'Início' : 'Fim'}
                value={dates[k]}
                onChange={(e) => range({ ...dates, [k]: e.target.value })}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {['Todos', 'Pendentes', 'Vinculados', 'Kits'].map((t) => (
              <Button key={t} variant={tab === t ? 'default' : 'outline'} size="sm" onClick={() => view(t)}>
                {t}
              </Button>
            ))}
          </div>
          {error && !edit && <p role="alert">{error}</p>}
          <div className="divide-y">
            {visible.map(({ line: l, row: r }) => (
              <div key={r.id + '/' + l.id} className="flex items-center flex-wrap gap-3 py-3 text-sm">
                <span className="flex-1 min-w-44">
                  <strong>
                    {l.sku || 'Sem SKU'} · #{r.id}
                  </strong>
                  <small className="block text-slate-500">
                    {l.name} · {r.store}
                  </small>
                </span>
                <span className="flex-1 min-w-40">
                  {l.error ||
                    (l.binding?.parts ?? l.needs).map((p) => p.quantity + ' × ' + p.sku).join(' + ')}
                  <small className="block text-slate-500">
                    {l.binding
                      ? l.binding.scope === 'store'
                        ? 'Por unidade vendida · Loja'
                        : 'Por unidade vendida · Linha do pedido'
                      : l.direct
                        ? 'Composição do Bling'
                        : l.suggestions
                          ? 'Sugestão comercial disponível'
                          : 'Sem associação'}
                  </small>
                </span>
                {l.editable && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      warn('');
                      choose({ row: r, line: l });
                    }}
                  >
                    {l.binding ? 'Revisar vínculo' : 'Vincular produto'}
                  </Button>
                )}
              </div>
            ))}
            {!visible.length && !error && (
              <p className="py-5 text-sm">
                {data ? 'Nenhum item para esta seleção.' : 'Consultando pedidos…'}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {edit && data && (
        <Mapping
          {...edit}
          data={data}
          busy={busy}
          error={error}
          save={save}
          close={() => choose(undefined)}
          reload={load}
        />
      )}
    </>
  );
}
