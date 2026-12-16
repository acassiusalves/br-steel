import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui-v2/select';
import { Table, TableBody, TableHeader, TableRow, TableHead, TableCell } from '@/components/ui-v2/table';
import { Label } from '@/components/ui-v2/label';
import { Pager } from './Pager';
import { History } from './History';
import { Ticket, ScanLine, History as HistoryIcon, PackageCheck, Search, Timer, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui-v2/input';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui-v2/button';
import { matchScan, type Needed } from '@/lib/finished/model';
import { api, field, val, type Props } from './controls';

export function Picking(props: Props) {
  const { data, save } = props;
  const [order, setOrder] = useState<{ order: string; needs: Needed[]; revision: string }>();
  const [volume, setVolume] = useState(1);
  const [scans, setScans] = useState<{ volume: number; code: string; quantity: number; sku: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const remaining = (sku: string) =>
    (order?.needs ?? []).reduce((sum, n) => sum + (n.sku === sku ? n.quantity : 0), 0) -
    scans.reduce((sum, n) => sum + (n.sku === sku ? n.quantity : 0), 0);

  const [delay, setDelay] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [query, search] = useState('');
  const [lot, look] = useState('');
  const finish = useRef<HTMLButtonElement>(null);
  const complete = !!order?.needs.length && order.needs.every((n) => remaining(n.sku) === 0);
  const read = scans.reduce((sum, n) => sum + n.quantity, 0);
  const total = order?.needs.reduce((sum, n) => sum + n.quantity, 0) ?? 0;
  const [page, setPage] = useState(1);
  const [all, setAll] = useState(false);
  const [number, setNumber] = useState('');
  const [lotCode, setLotCode] = useState('');
  const [detail, show] = useState('');
  const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const today = day(new Date().toISOString());
  const history = data.events.filter(
    (e) =>
      e.action === 'pick' &&
      (all || day(e.at) === today) &&
      [e.order, e.note, e.actor, ...e.lines.flatMap((l) => [l.sku, l.orderSku, l.lot])]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const matches = lot.trim()
    ? data.lots
        .filter((l) =>
          [l.sku, l.serial, l.code].some((s) => s?.toLowerCase().includes(lot.trim().toLowerCase())),
        )
        .slice(0, 12)
    : [];
  useEffect(() => {
    setCountdown(complete && delay ? delay : null);
  }, [complete, delay]);
  useEffect(() => {
    if (!complete || countdown === null) return;
    function cancel() {
      if (document.hidden) {
        setCountdown(null);
        setDelay(0);
      }
    }
    document.addEventListener('visibilitychange', cancel);
    const timer = window.setTimeout(() => {
      if (document.hidden) cancel();
      else if (countdown <= 1) finish.current?.click();
      else setCountdown(countdown - 1);
    }, 1000);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [complete, countdown]);
  const fromOrder = useSearchParams().get('pedido');
  const opened = useRef('');
  useEffect(() => {
    if (!fromOrder || opened.current === fromOrder) return;
    opened.current = fromOrder;
    setNumber(fromOrder);
    void load(fromOrder);
  }, [fromOrder]);
  const [queue, queueNext] = useState<string[]>([]);
  const [group, pack] = useState('');
  async function load(code: string, rest: string[] = [], parcel = '') {
    queueNext(rest);
    pack(parcel);
    setOrder(undefined);
    setScans([]);
    setCountdown(null);
    setDelay(0);
    setBusy(true);
    setError('');
    try {
      let key = code.trim();
      if (!/^(#|BRP-)\d+$/i.test(key)) {
        const match = await fetch('/api/operations/pedidos/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reference: key }),
        });
        const answer = await match.json();
        if (!match.ok) throw new Error(answer.error);
        if (answer.ids.length) {
          const [id, ...others] = answer.ids;
          key = '#' + id;
          queueNext(others);
          pack(answer.group || '');
        } else if (!/^\d+$/.test(key)) throw new Error('Código ausente nos últimos 93 dias. Use #ID.');
      }
      const r = await fetch(api + '?order=' + encodeURIComponent(key), { cache: 'no-store' });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error);
      setVolume(1);
      setOrder(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ops-page">
      <div className="ops-header">
        <div>
          <h1 className="ops-title">Picking de Estoque</h1>
          <p className="text-muted-foreground">
            Leia a etiqueta de separação ou informe o número do pedido.{' '}
            <Link href="/pedidos" className="text-primary hover:underline">
              Ver pedidos
            </Link>
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-4 items-start">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex-1 basis-44 space-y-1.5">
                  <CardTitle>Registrar Saída</CardTitle>
                  <CardDescription>Busque o pedido e depois leia as etiquetas dos produtos.</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Timer className="h-4 w-4 text-muted-foreground" />
                  <Select
                    value={!delay ? 'manual' : String(delay * 1000)}
                    onValueChange={(value) => {
                      if (value === 'manual') {
                        setDelay(0);
                      } else {
                        setDelay(Number(value) / 1000);
                      }
                    }}
                  >
                    <SelectTrigger className="w-[100px] h-8 text-xs">
                      <SelectValue placeholder="Timer" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manual">Manual</SelectItem>
                      <SelectItem value="3000">3s</SelectItem>
                      <SelectItem value="5000">5s</SelectItem>
                      <SelectItem value="10000">10s</SelectItem>
                      <SelectItem value="15000">15s</SelectItem>
                      <SelectItem value="20000">20s</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {order ? (
                <>
                  {' '}
                  <div className="ops-row">
                    <strong>Pedido #{order.order}</strong>
                    {group && (
                      <span className="text-xs block">
                        Pacote {group} · {queue.length + 1} a conferir
                      </span>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (scans.length && !window.confirm('Descartar as leituras deste pedido?')) return;
                        queueNext([]);
                        pack('');
                        setDelay(0);
                        setOrder(undefined);
                        setScans([]);
                        setError('');
                      }}
                    >
                      Trocar pedido
                    </Button>
                  </div>
                </>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void load(number.trim());
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-2">
                    <Label htmlFor="order-number">Pedido</Label>
                    <div className="flex gap-2">
                      <Input
                        id="order-number"
                        value={number}
                        onChange={(e) => setNumber(e.target.value)}
                        placeholder="Pedido, pacote, rastreio, QR ou BRP"
                        autoFocus
                      />
                      <Button type="submit" aria-label="Buscar pedido" disabled={busy || !number.trim()}>
                        <Search />
                      </Button>
                    </div>
                  </div>
                </form>
              )}
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  look(lotCode);
                }}
              >
                <Label htmlFor="picking-lot-code">Lote</Label>
                <div className="flex gap-2">
                  <Input
                    id="picking-lot-code"
                    value={lotCode}
                    onFocus={() => setDelay(0)}
                    onChange={(event) => {
                      look('');
                      setLotCode(event.target.value);
                    }}
                    placeholder="Bipe ou digite o código do lote"
                  />

                  <Button type="submit" variant="outline" disabled={!lotCode.trim()}>
                    Consultar lote
                  </Button>
                </div>
                {matches.map((l) => (
                  <p key={l.code} className="border-t py-2 break-words">
                    {l.sku} · {l.code} · {l.status === 'active' ? l.remaining + ' un.' : 'Indisponível'}
                  </p>
                ))}
                {lot && !matches.length && <p>Nenhum lote encontrado.</p>}
              </form>
              {order ? (
                <form
                  className="grid grid-cols-2 gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setError('');
                    setCountdown(null);
                    const f = new FormData(e.currentTarget),
                      code = val(f, 'scan'),
                      quantity = Number(f.get('quantity'));
                    const match = matchScan(code, data.products, data.lots, order.needs);
                    if (
                      !match ||
                      !Number.isSafeInteger(quantity) ||
                      quantity < 1 ||
                      quantity > remaining(match.sku)
                    ) {
                      setError('Confira o código e a quantidade pendente no pedido.');
                      return;
                    }
                    const lot = data.lots.find((l) => l.code === match.lot);
                    if (
                      lot &&
                      quantity +
                        scans
                          .filter(
                            (s) => matchScan(s.code, data.products, data.lots, order.needs)?.lot === lot.code,
                          )
                          .reduce((n, s) => n + s.quantity, 0) >
                        lot.remaining
                    ) {
                      setError('Saldo do lote insuficiente ou peça repetida.');
                      return;
                    }
                    setScans([...scans, { volume, code, quantity, sku: match.sku }]);
                    e.currentTarget.reset();
                    e.currentTarget.querySelector('input')?.focus();
                  }}
                >
                  <label className="grid col-span-2 gap-1 text-sm">
                    SKU, GTIN, lote ou serial
                    <input placeholder="Bipe o produto" name="scan" className={field} required autoFocus />
                  </label>
                  <label className="grid min-w-0 gap-1 text-sm">
                    Volume
                    <input
                      className={field}
                      type="number"
                      min={1}
                      max={1000000}
                      value={volume || ''}
                      required
                      onChange={(e) => setVolume(Number(e.target.value))}
                    />
                  </label>
                  <label className="grid min-w-0 gap-1 text-sm">
                    Unidades
                    <input
                      name="quantity"
                      type="number"
                      className={field}
                      min={1}
                      defaultValue={1}
                      required
                    />
                  </label>
                  <Button className="col-span-2">Conferir</Button>
                </form>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="serial-number" className="text-muted-foreground/50">
                    Produto
                  </Label>
                  <Input
                    id="serial-number"
                    disabled
                    placeholder="Bipe a etiqueta do estoque, SN, SKU ou EAN"
                  />
                </div>
              )}
              {error && (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              )}
            </CardContent>
            <CardFooter className="flex flex-col gap-2">
              {' '}
              {countdown !== null && (
                <Button variant="outline" onClick={() => setDelay(0)}>
                  Cancelar finalização em {countdown}s
                </Button>
              )}
              {order ? (
                <>
                  {' '}
                  <Button
                    ref={finish}
                    className="w-full"
                    disabled={!complete || !data.ledger || busy}
                    onClick={async () => {
                      setCountdown(null);
                      setDelay(0);
                      const ok = await save({
                        action: 'pick',
                        order: order.order,
                        revision: order.revision,
                        scans: scans.map(({ code, quantity, volume }) => ({ code, quantity, volume })),
                      });
                      if (ok) {
                        setOrder(undefined);
                        setScans([]);
                        setError('');
                        if (queue.length) await load('#' + queue[0], queue.slice(1), group);
                      }
                    }}
                  >
                    <PackageCheck />
                    Confirmar Saída do Estoque
                  </Button>
                </>
              ) : (
                <Button className="w-full" disabled>
                  <PackageCheck />
                  Confirmar Saída do Estoque
                </Button>
              )}
            </CardFooter>
          </Card>
          {!order && (
            <>
              {' '}
              {data.preview?.orders.length ? (
                <div>
                  <p className="text-xs mb-2 text-muted-foreground">Pedidos de teste</p>
                  <div className="flex flex-wrap gap-1">
                    {data.preview.orders.map((id) => (
                      <Button
                        key={id}
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void load(id)}
                      >
                        #{id}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
        <div className="min-w-0 lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <Card className={!order ? 'bg-muted/50 border-dashed' : 'border-primary'}>
            <CardHeader>
              <CardTitle>Conferência do Pedido</CardTitle>
              <CardDescription>Dados do pedido de venda.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {order ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Pedido #{order.order} · {read} de {total} unidades
                  </p>{' '}
                  {Array.from(new Set(order.needs.map((n) => n.sku))).map((sku) => {
                    const lines = order.needs.filter((n) => n.sku === sku);
                    const qty = lines.reduce((n, r) => n + r.quantity, 0);
                    return (
                      <div key={sku} className="rounded-lg border p-4 text-sm">
                        <div className="flex justify-between">
                          <strong>{sku}</strong>
                          <span>
                            {qty - remaining(sku)} / {qty}
                          </span>
                        </div>
                        <p>
                          {lines
                            .map((n) =>
                              n.orderSku === sku
                                ? data.products.find((p) => p.sku === sku)?.name
                                : (n.kit ? 'Kit ' : 'Vendido como ') + n.orderSku + ' × ' + n.quantity,
                            )
                            .join(' · ')}
                        </p>
                        <progress
                          className="w-full accent-emerald-600"
                          value={qty - remaining(sku)}
                          max={qty}
                        />
                      </div>
                    );
                  })}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center text-center text-muted-foreground py-10 h-full">
                  <Ticket className="h-12 w-12 mb-4" />
                  <p>Aguardando um pedido...</p>
                </div>
              )}
            </CardContent>
          </Card>
          <Card className={read === 0 ? 'bg-muted/50 border-dashed' : 'border-primary'}>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div className="space-y-1.5">
                <CardTitle>Produtos Lidos</CardTitle>
                <CardDescription>Itens do estoque que foram bipados.</CardDescription>
              </div>

              {read > 0 && (
                <span className="text-green-600">
                  {read} / {total}
                </span>
              )}
            </CardHeader>
            <CardContent>
              {!scans.length ? (
                <div className="flex flex-col items-center justify-center text-center text-muted-foreground py-10 h-full">
                  <ScanLine className="h-12 w-12 mb-4" />
                  <p>Aguardando a leitura dos produtos...</p>
                </div>
              ) : (
                scans.map((s, i) => (
                  <div key={i} className="ops-row text-sm border-t pt-2">
                    <div className="break-all">
                      <strong>
                        {s.sku} × {s.quantity}
                      </strong>
                      <p>
                        Vol. {s.volume} · {s.code}
                      </p>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={'Remover ' + s.code}
                      onClick={() => setScans(scans.filter((_, idx) => idx !== i))}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row justify-between items-center gap-4">
            <div className="flex items-center gap-2 self-start">
              <HistoryIcon className="h-5 w-5" />
              <div className="space-y-1.5">
                <CardTitle>{all ? 'Histórico de picking' : 'Resumo do Picking de Hoje'}</CardTitle>
                <CardDescription>
                  {all
                    ? 'Todas as saídas registradas.'
                    : 'Lista de todos os produtos que saíram do estoque na data de hoje.'}
                </CardDescription>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row w-full sm:w-auto items-center gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setAll(!all);
                  setPage(1);
                }}
              >
                {all ? 'Hoje' : 'Histórico'}
              </Button>
              <Input
                className="sm:w-80"
                placeholder="Buscar pedido, SKU, lote ou operador"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader className="sticky top-0 bg-card">
              <TableRow>
                <TableHead>Horário</TableHead>
                <TableHead>Produto</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>Nº de Série (SN)</TableHead>
                <TableHead className="text-right">Pedido</TableHead>
                <TableHead className="text-center">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!history.length && (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center">
                    Nenhuma saída encontrada.
                  </TableCell>
                </TableRow>
              )}
              {history.slice((page - 1) * 10, page * 10).map((e) => (
                <TableRow key={e.id}>
                  <TableCell>
                    {all && day(e.at)}{' '}
                    {new Date(e.at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
                  </TableCell>
                  <TableCell>
                    {e.lines.map((l) => data.products.find((p) => p.sku === l.sku)?.name ?? l.sku).join(', ')}
                  </TableCell>
                  <TableCell>{e.lines.map((l) => l.sku).join(', ')}</TableCell>
                  <TableCell>
                    {e.lines.map((l) => data.lots.find((r) => r.code === l.lot)?.serial || '—').join(', ')}
                  </TableCell>
                  <TableCell className="text-right font-semibold">{e.order}</TableCell>
                  <TableCell className="text-center">
                    <Button size="sm" variant="outline" onClick={() => show(detail === e.id ? '' : e.id)}>
                      Detalhes
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager size={10} total={history.length} page={page} set={setPage} />
          {history
            .filter((e) => e.id === detail)
            .map((event) => (
              <History key={event.id} event={event} {...props} />
            ))}
        </CardContent>
      </Card>
    </div>
  );
}
