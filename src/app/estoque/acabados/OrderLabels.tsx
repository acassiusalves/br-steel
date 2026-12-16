import { useState, useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { orderApi, monthRange, type OrdersData } from '@/lib/finished/orders';
import { Printer, Filter, Search, Settings } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTrigger,
  DialogTitle,
} from '@/components/ui-v2/dialog';
import { Button } from '@/components/ui-v2/button';
import { Input } from '@/components/ui-v2/input';
import { Checkbox } from '@/components/ui-v2/checkbox';
import { Table, TableHeader, TableBody, TableHead, TableCell, TableRow } from '@/components/ui-v2/table';
import { type Props, api, field } from './controls';
import { type Needed } from '@/lib/finished/model';
import { Labels } from './Labels';
type Order = { order: string; needs: Needed[] };
async function lookup(id: string): Promise<Order> {
  const res = await fetch(api + '?order=' + encodeURIComponent('#' + id.replace(/^#/, '')), {
    cache: 'no-store',
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}
export function OrderLabels({ open, feedback, ...props }: Props & { open: () => void; feedback: ReactNode }) {
  const { data } = props;
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, select] = useState<string[]>([]);
  const [filters, toggle] = useState(false),
    [term, search] = useState(''),
    [depot, filter] = useState(''),
    [sku, product] = useState('');
  const [error, warn] = useState(''),
    [plan, preview] = useState<Record<string, number>>();
  const requested = useSearchParams().get('pedido');
  useEffect(() => {
    if (!data.canPick) return;
    let ignore = false;
    async function fetchOrders() {
      if (requested) return [await lookup(requested)];
      const res = await fetch(orderApi + '?' + new URLSearchParams(monthRange()), { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      return (body.data as OrdersData).rows
        .filter((o) => !o.picked && !o.blocked && !o.cancelled && !o.gate)
        .map((o) => ({ order: o.id, needs: o.lines.flatMap((l) => l.needs) }));
    }
    void fetchOrders()
      .then((list) => {
        if (ignore) return;
        setOrders(list);
        select(requested ? [requested] : []);
        warn('');
      })
      .catch((e) => {
        if (!ignore) {
          setOrders([]);
          warn(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      ignore = true;
    };
  }, [data.canPick, requested, data.version]);
  const lots = data.lots
    .filter(
      (l) =>
        l.status === 'active' && l.remaining > 0 && (!data.preview || l.deposit === data.preview.deposit),
    )
    .sort((a, b) => a.created.localeCompare(b.created));
  const place = (o: Order) => [
    ...new Set(lots.filter((l) => o.needs.some((n) => l.sku === n.sku)).map((l) => String(l.deposit))),
  ];
  const rows = orders.filter(
    (o) =>
      (!depot || place(o).includes(depot)) &&
      (!sku || o.needs.some((n) => n.sku === sku)) &&
      [o.order, 'BRP-' + o.order, ...o.needs.flatMap((n) => [n.sku, n.orderSku])]
        .join(' ')
        .toLowerCase()
        .includes(term.trim().replace(/^#/, '').toLowerCase()),
  );
  const checked = rows.filter((o) => selected.includes(o.order));
  async function prepare(list: Order[]) {
    try {
      const fresh: Order[] = [];
      for (const row of list) fresh.push(await lookup(row.order));
      if (JSON.stringify(fresh.map((row) => row.needs)) !== JSON.stringify(list.map((row) => row.needs))) {
        warn('Um vínculo ou pedido mudou. Atualize a página antes de imprimir.');
        return;
      }
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
      return;
    }
    const batch: Record<string, number> = {};
    warn('');
    for (const o of list)
      for (const n of o.needs) {
        let left = n.quantity;
        for (const l of lots) {
          if (
            (depot && String(l.deposit) !== depot) ||
            !left ||
            l.sku !== n.sku ||
            data.products.some((p) => p.sku === l.sku && p.transit)
          )
            continue;
          const amount = Math.min(left, l.remaining - (batch[l.code] || 0));
          if (amount > 0) {
            batch[l.code] = (batch[l.code] || 0) + amount;
            left -= amount;
          }
        }
        if (left) {
          warn('Saldo insuficiente para ' + n.sku + '. Confira os lotes antes de imprimir.');
          return;
        }
      }
    preview(batch);
  }
  return (
    <>
      {' '}
      <div className="ops-page">
        <div className="ops-header">
          <div>
            <h1 className="ops-title">Etiquetas por Localização</h1>
            <p className="text-muted-foreground">
              Filtre os pedidos por depósito e SKU para imprimir suas etiquetas.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {data.admin && (
              <Button asChild variant="outline">
                <Link href="/cadastro/modelos-de-etiqueta">
                  <Settings />
                  Gerenciar Modelos
                </Link>
              </Button>
            )}
            <Button variant="outline" onClick={open}>
              <Printer className="mr-2 h-4 w-4" />
              Etiquetas de estoque
            </Button>
            <Dialog open={filters} onOpenChange={toggle}>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <Filter className="mr-2 h-4 w-4" />
                  Filtrar Pedidos
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Filtros de Pedidos</DialogTitle>
                  <DialogDescription>
                    Selecione os depósitos e os produtos para visualizar os pedidos.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-4">
                  <label className="text-sm">
                    Depósito
                    <select className={field} value={depot} onChange={(e) => filter(e.target.value)}>
                      <option value="">Todos</option>
                      {[...new Set(lots.map((l) => l.deposit))].map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    Produto
                    <select className={field} value={sku} onChange={(e) => product(e.target.value)}>
                      <option value="">Todos</option>
                      {[...new Set(orders.flatMap((o) => o.needs.map((n) => n.sku)))].map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </label>
                  <Button onClick={() => toggle(false)}>Aplicar filtros</Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <Card>
          <CardHeader>
            <div className="flex flex-wrap justify-between items-start gap-4">
              <div className="space-y-1.5">
                <CardTitle>Pedidos Encontrados ({rows.length})</CardTitle>
                <CardDescription>
                  {requested
                    ? 'Pedido selecionado em Vendas.'
                    : 'Pedidos do mês com vínculo válido e conferência pendente.'}{' '}
                  <Link className="text-primary" href="/pedidos">
                    Ver pedidos
                  </Link>
                </CardDescription>
              </div>
              <form
                className="relative flex gap-2 w-full max-w-sm"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!term || !data.canPick) return;
                  try {
                    const item = await lookup(term.trim());
                    setOrders((old) => [item, ...old.filter((o) => o.order !== item.order)]);
                    warn('');
                  } catch (e) {
                    warn(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-10"
                  placeholder="Buscar por pedido ou SKU"
                  value={term}
                  onChange={(e) => {
                    search(e.target.value);
                    warn('');
                  }}
                />
                {data.canPick && !data.preview && (
                  <Button disabled={!/^#?\d+$/.test(term)}>Consultar ID</Button>
                )}
              </form>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && <p role="alert">{error}</p>}
            {!!checked.length && (
              <Button onClick={() => prepare(checked)}>
                <Printer />
                Imprimir selecionados ({checked.length})
              </Button>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Selecionar pedidos"
                      checked={!!rows.length && checked.length === rows.length}
                      onCheckedChange={(v) => select(v ? rows.map((o) => o.order) : [])}
                    />
                  </TableHead>
                  <TableHead>Cód. Pedido</TableHead>
                  <TableHead>Produto</TableHead>
                  <TableHead>Depósito</TableHead>
                  <TableHead>Quantidade</TableHead>
                  <TableHead className="text-center">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o) => (
                  <TableRow key={o.order}>
                    <TableCell>
                      <Checkbox
                        aria-label={'Selecionar pedido ' + o.order}
                        checked={selected.includes(o.order)}
                        onCheckedChange={(v) =>
                          select(v ? [...selected, o.order] : selected.filter((id) => id !== o.order))
                        }
                      />
                    </TableCell>
                    <TableCell>#{o.order}</TableCell>
                    <TableCell>{o.needs.map((n) => n.sku).join(', ')}</TableCell>
                    <TableCell>{place(o).join(', ') || '—'}</TableCell>
                    <TableCell>{o.needs.reduce((n, l) => n + l.quantity, 0)}</TableCell>
                    <TableCell className="text-center">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={'Etiquetas do pedido ' + o.order}
                        onClick={() => prepare([o])}
                      >
                        <Printer />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!rows.length && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-10">
                      {data.canPick
                        ? 'Nenhum pedido encontrado. Consulte pelo ID do pedido.'
                        : 'Use Etiquetas de estoque para imprimir por lote.'}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">
              {data.preview ? 'Pedidos fictícios · ' : ''}Etiquetas de estoque por lote, sem baixa de saldo ou
              emissão de frete.
            </p>
          </CardContent>
        </Card>
      </div>
      {plan && <Labels {...props} plan={plan} close={() => preview(undefined)} feedback={feedback} />}
    </>
  );
}
