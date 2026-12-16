import { Table, TableHeader, TableBody, TableHead, TableCell, TableRow } from '@/components/ui-v2/table';
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card';
import { type FormEvent, type ReactNode, useEffect, useId } from 'react';
import { ProductThumbnail } from '@/components/products/product-thumbnail';
import { cn } from '@/lib/utils';
import { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Columns3,
  Ellipsis,
  Filter,
  PlusCircle,
  Printer,
  RefreshCw,
  Barcode,
  ChevronDown,
  ArrowLeftRight,
  Undo2,
  Package,
  DollarSign,
  AlertTriangle,
  ChevronRight,
  Search,
  Warehouse,
} from 'lucide-react';
import { Button } from '@/components/ui-v2/button';
import { Input } from '@/components/ui-v2/input';
import { Switch } from '@/components/ui-v2/switch';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui-v2/tabs';
import {
  DropdownMenu as Menu,
  DropdownMenuContent as Content,
  DropdownMenuItem as Item,
  DropdownMenuTrigger as Trigger,
  DropdownMenuCheckboxItem as Check,
} from '@/components/ui-v2/dropdown-menu';
import { notifyOperationsChanged } from '@/lib/operation-client';
import { lotValueCents, canPrintLot, type Lot, type Overview } from '@/lib/finished/model';
import { date, money, field, type Props } from './controls';
import { Pager } from './Pager';
import EstoqueClient from '../EstoqueClient';

const origin = { opening: 'Saldo inicial', production: 'Produção', external: 'Externa' };
const status = { pending: 'Aguardando Bling', active: 'Ativo', void: 'Anulado' };
type Go = (area: string, sku?: string, lot?: string, codes?: string[], search?: string) => void;
export function Depots({ data }: { data: Overview }) {
  const remote = new Map<number, string>();
  for (const row of data.catalog) for (const d of row.locations ?? []) remote.set(d.id, d.name);
  return (
    <div className="space-y-4 text-sm">
      {remote.size > 0 && (
        <div>
          <h3 className="font-semibold mb-2">Bling</h3>
          {[...remote].map(([id, name]) => (
            <p className="ops-row border-t py-2" key={id}>
              {name}
              <span className="text-muted-foreground">{id}</span>
            </p>
          ))}
        </div>
      )}
      <h3 className="font-semibold">Produtos acabados</h3>
      {[
        ...new Set(
          data.products.map(
            (p) => p.account + ' · ' + (p.owner === 'local' ? 'Local' : 'Bling') + ' · Dep. ' + p.deposit,
          ),
        ),
      ].map((key) => (
        <p key={key}>{key}</p>
      ))}
      {!data.products.length && <p>Nenhum depósito vinculado aos produtos acabados.</p>}
    </div>
  );
}
function ScanLotForm({ onScan }: { onScan: (code: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const [value, setValue] = useState('');
  const code = value.trim().toUpperCase();
  useEffect(() => {
    field.current?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (code) onScan(code);
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/35 p-3 sm:flex-nowrap sm:p-4"
    >
      <div className="min-w-0 flex-1 basis-48 sm:max-w-sm">
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
          Código do lote ou etiqueta
        </label>
        <Input
          id={id}
          ref={field}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          required
          maxLength={512}
          placeholder="Ex.: L0029"
          autoComplete="off"
        />
      </div>
      <Button type="submit" disabled={!code}>
        Consultar
      </Button>
    </form>
  );
}

const summaryCardClass = 'rounded-lg border bg-card shadow-none hover:shadow-sm';
const SummaryCard = ({
  title,
  icon,
  value,
  children,
  className,
}: {
  title: string;
  icon: ReactNode;
  value: ReactNode;
  children?: ReactNode;
  className?: string;
}) => (
  <Card className={cn(summaryCardClass, className)}>
    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
      <CardTitle className="text-sm font-medium leading-none">{title}</CardTitle>
      {icon}
    </CardHeader>
    <CardContent className="space-y-1">
      <div className="text-2xl font-bold tabular-nums">{value}</div>
      {children}
    </CardContent>
  </Card>
);

export function Inventory({
  data,
  go,
  lotsPage,
  refresh,
}: Props & { go: Go; lotsPage: boolean; refresh: () => Promise<void> }) {
  const params = useSearchParams();
  const [term, search] = useState(params.get('q') || (!params.get('area') ? params.get('sku') : '') || '');
  const depot =
    params.get('deposito') ??
    (params.has('sku') && !params.has('area') ? '' : String(data.preview?.deposit ?? ''));
  function filter(value: string) {
    const query = new URLSearchParams(params.toString());
    query.set('deposito', value);
    window.history.replaceState(null, '', '?' + query);
  }
  const [scannerOpen, setScannerOpen] = useState(false),
    scannerId = useId();
  const [scanError, setScanError] = useState('');
  const [onlyMissingCost, setOnlyMissingCost] = useState(false);
  const [size, setSize] = useState(lotsPage ? 25 : 10);
  const [expanded, open] = useState(false);
  const [source, setSource] = useState('');
  const [group, setGroup] = useState(false);
  const [hidden, hide] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const products = new Map(data.products.map((p) => [p.sku, p]));
  const matches = (...fields: unknown[]) => fields.join(' ').toLowerCase().includes(term.trim().toLowerCase());
  const lots = data.lots
    .filter(
      (l) =>
        (lotsPage || (l.status === 'active' && l.remaining > 0)) &&
        (!depot || String(l.deposit) === depot) &&
        (!source || source === l.owner) &&
        matches(
          l.sku,
          products.get(l.sku)?.name,
          l.serial,
          l.code,
          l.opNumber,
          l.document,
          l.deposit,
          l.proof,
          l.account,
          status[l.status],
        ),
    )
    .sort((a, b) => b.created.localeCompare(a.created));
  const sum = (items: Lot[], entry = false) => items.reduce((n, l) => n + (entry ? l.quantity : l.remaining), 0);
  const cost = (items: Lot[], entry = false) =>
    items.length && items.every((l) => l.cost != null)
      ? items.reduce((n, l) => n + lotValueCents(l, entry ? l.quantity : l.remaining)!, 0) / 100
      : undefined;
  const rows = new Map<string, Lot[]>();
  for (const l of lots) {
    if (onlyMissingCost && data.admin && l.cost != null) continue;
    const key = group ? JSON.stringify([l.sku, l.owner, l.deposit, l.account]) : l.code;
    const row = rows.get(key) ?? [];
    row.push(l);
    rows.set(key, row);
  }

  const current = Math.max(1, Math.min(page, Math.ceil(rows.size / size)));
  const start = (current - 1) * size;
  const visible = [...rows.values()].slice(start, start + size);
  const columns = ['SN', 'Depósito', 'Tipo', 'Lote', ...(data.admin ? ['Custo Unit.', 'Custo Total'] : [])];
  const show = (name: string) => !hidden.includes(name);
  const searchBox = (
    <div
      className={
        lotsPage ? 'relative min-w-0 basis-full sm:flex-1 sm:basis-auto sm:max-w-md' : 'relative grow sm:grow-0'
      }
    >
      <Search className="absolute left-3 top-3 text-muted-foreground" size={16} />
      <Input
        ref={input}
        aria-label="Buscar produto ou lote"
        placeholder={lotsPage ? 'Lote, produto, OP ou documento' : 'Buscar produto, SKU, SN ou lote'}
        className={lotsPage ? 'pl-9' : 'pl-9 sm:w-[280px]'}
        value={term}
        onChange={(e) => {
          search(e.target.value);
          setPage(1);
        }}
      />
    </div>
  );
  const deposits = (
    <select
      className={field + ' sm:w-auto'}
      aria-label="Depósito"
      value={depot}
      onChange={(e) => {
        filter(e.target.value);
        setPage(1);
      }}
    >
      <option value="">Todos os depósitos</option>
      {[...new Set(data.lots.map((l) => l.deposit))].map((d) => (
        <option key={d} value={d}>
          Dep. {d}
        </option>
      ))}
    </select>
  );
  async function reload() {
    setLoading(true);
    try {
      notifyOperationsChanged();
      await refresh();
    } finally {
      setLoading(false);
    }
  }
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="icon" disabled={loading} aria-label="Atualizar estoque" onClick={reload}>
        <RefreshCw className={loading ? 'animate-spin' : ''} />
      </Button>
      {data.manage && (
        <Button variant="outline" onClick={() => go('Histórico')}>
          <Undo2 />
          Devoluções
        </Button>
      )}
      <Menu>
        <Trigger asChild>
          <Button variant="outline">
            <ArrowLeftRight />
            Movimentar
            <ChevronDown />
          </Button>
        </Trigger>
        <Content align="end">
          <Item onSelect={() => go('Depósitos')}>Depósitos</Item>
          <Item asChild>
            <Link href="/estoque/lotes">Lotes</Link>
          </Item>
          {data.manage && <Item onSelect={() => go('Histórico')}>Histórico</Item>}
          {data.admin &&
            ['Transferência', 'Custos'].map((a) => (
              <Item key={a} onSelect={() => go(a)}>
                {a}
              </Item>
            ))}
        </Content>
      </Menu>
      {(data.canReceive || data.admin) && (
        <div className="inline-flex">
          <Button disabled={!data.ledger} className="rounded-r-none" onClick={() => go('Receber')}>
            <PlusCircle />
            Nova entrada
          </Button>
          <Menu>
            <Trigger asChild>
              <Button className="rounded-l-none border-l border-white/30 px-2" aria-label="Opções de entrada">
                <ChevronDown />
              </Button>
            </Trigger>
            <Content align="end">
              <Item disabled={!data.ledger} onSelect={() => go('Receber')}>
                Receber produto acabado
              </Item>
              {data.admin && (
                <Item asChild>
                  <Link href="/produtos/novo">Novo produto</Link>
                </Item>
              )}
              <Item onSelect={() => go('Depósitos')}>Depósitos</Item>
            </Content>
          </Menu>
        </div>
      )}
    </div>
  );
  const details = (l: Lot) => (
    <button
      className="font-medium text-primary hover:underline whitespace-nowrap"
      onClick={() => {
        go('Detalhes', l.sku, l.code, undefined, term);
      }}
    >
      {l.code}
      {lotsPage && <ChevronRight className="inline size-4" />}
    </button>
  );
  const print = (l: Lot) =>
    data.manage &&
    canPrintLot(l) && (
      <Button
        size="icon"
        variant="ghost"
        title="Imprimir etiquetas"
        aria-label={'Imprimir etiquetas de ' + l.code}
        onClick={() => go('Imprimir', l.sku, l.code)}
      >
        <Printer />
      </Button>
    );
  const label = (l: Lot) => (
    <div className="min-w-48 max-w-sm">
      <div className="line-clamp-2 font-medium" title={products.get(l.sku)?.name}>
        {products.get(l.sku)?.name ?? l.sku}
      </div>
      <small className="block text-muted-foreground">{l.sku}</small>
    </div>
  );
  const pager = (
    <Pager
      page={current}
      size={size}
      total={rows.size}
      set={setPage}
      resize={
        lotsPage
          ? undefined
          : (n) => {
              setSize(n);
              setPage(1);
            }
      }
    />
  );
  if (lotsPage)
    return (
      <div className="ops-page">
        <header className="ops-header">
          <div className="min-w-0 space-y-1">
            <Link
              href="/estoque"
              className={` inline-flex items-center gap-1.5 text-sm font-medium text-foreground/70 hover:text-foreground`}
            >
              <ArrowLeft aria-hidden="true" className="size-4" /> Estoque
            </Link>
            <h1 className="ops-title">Lotes de estoque</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={scannerOpen}
              aria-controls={scannerId}
              onClick={() => setScannerOpen((value) => !value)}
            >
              <Barcode aria-hidden="true" className="size-4" /> Bipar lote
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={loading} onClick={reload}>
              <RefreshCw aria-hidden="true" className={`size-4 ${loading ? 'motion-safe:animate-spin' : ''}`} />{' '}
              Atualizar
            </Button>
          </div>
        </header>

        <div id={scannerId} hidden={!scannerOpen}>
          {scannerOpen && (
            <ScanLotForm
              onScan={(code) => {
                const l = data.lots.find((l) => [l.code, l.serial?.toUpperCase()].includes(code));
                if (l) go('Detalhes', l.sku, l.code, undefined, term);
                else setScanError('Lote não encontrado.');
              }}
            />
          )}
          {scanError && <p role="alert">{scanError}</p>}
        </div>
        <section
          aria-label="Lotes registrados"
          aria-busy={loading}
          className="min-w-0 overflow-hidden rounded-lg border bg-card"
        >
          <form
            className="flex flex-wrap gap-2 border-b p-3 sm:flex-nowrap sm:p-4"
            onSubmit={(e) => {
              e.preventDefault();
              const l = lots.find((l) => [l.code, l.serial].includes(term.trim()));
              if (l) go('Detalhes', l.sku, l.code, undefined, term);
              else setPage(1);
            }}
          >
            {searchBox}
            {deposits}
            <Button>Buscar</Button>
          </form>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-b bg-muted/20 px-3 py-2.5 text-xs sm:flex sm:gap-x-6 sm:px-4">
            {[
              ['Lotes carregados', lots.length],
              ['Produtos distintos', new Set(lots.map((l) => l.sku)).size],
              ['Quantidade de entrada', sum(lots, true)],
              ...(data.admin ? [['Custo das entradas', money(cost(lots, true))]] : []),
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-auto">
            <Table
              aria-label="Lotes de estoque"
              className="[&_td]:px-2.5 [&_td]:py-2 [&_th]:h-9 [&_th]:px-2.5 sm:[&_td]:px-4 sm:[&_th]:px-4"
            >
              <TableHeader>
                <TableRow>
                  {[
                    'Lote',
                    'Documento',
                    'Depósito e origem',
                    'Produto',
                    'Saldo / Qtd.',
                    ...(data.admin ? ['Custo'] : []),
                    'Entrada',
                    '',
                  ].map((c) => (
                    <TableHead className="whitespace-nowrap" key={c}>
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(([l]) => (
                  <TableRow key={l.code}>
                    <TableCell>
                      {details(l)}
                      <small className="block text-muted-foreground">{status[l.status]}</small>
                    </TableCell>
                    <TableCell>
                      {l.document || '—'}
                      <small className="block text-muted-foreground">
                        {l.opNumber ? 'OP ' + l.opNumber : l.serial}
                      </small>
                    </TableCell>
                    <TableCell>
                      Dep. {l.deposit}
                      <small className="block text-muted-foreground">
                        {l.owner === 'local' ? 'Local' : 'Bling'} · {origin[l.origin]}
                      </small>
                    </TableCell>
                    <TableCell>{label(l)}</TableCell>
                    <TableCell>
                      {l.remaining} / {l.quantity}
                    </TableCell>
                    {data.admin && <TableCell className="whitespace-nowrap">{money(cost([l], true))}
                      {l.basis === 'production' && <small className="block text-muted-foreground">{l.costing?.time ? 'Custo de produção' : 'Consumo da OP'}</small>}
                      {l.costing && l.cost == null && <small className="block text-amber-700">{l.costing.items.length ? 'Custo pendente' : 'Sem consumo'}</small>}
                    </TableCell>}
                    <TableCell>{date(l.created)}</TableCell>
                    <TableCell>{print(l)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {pager}
        </section>
      </div>
    );
  const balances = new Map(data.balances.map((r) => [r.sku, r.balance]));
  const available = new Map<string, number>();
  for (const l of data.lots)
    if (l.status === 'active') available.set(l.sku, (available.get(l.sku) ?? 0) + l.remaining);
  const qtyFor = (sku: string) => available.get(sku) ?? 0;
  const selectedProducts = data.products.filter(
    (p) =>
      (!source || p.owner === source) &&
      (!depot || String(p.deposit) === depot) &&
      (!term || matches(p.name, p.sku, p.gtin, p.group, p.deposit) || lots.some((l) => l.sku === p.sku)),
  );
  const alert = selectedProducts.filter(
    (p) =>
      p.transit || (p.kind === 'final' && p.owner === 'bling' && balances.get(p.sku)?.physical !== qtyFor(p.sku)),
  );
  const pending = data.lots.filter(
    (l) =>
      l.status === 'pending' &&
      (!depot || String(l.deposit) === depot) &&
      (!source || source === l.owner) &&
      matches(l.sku, l.code, l.document, products.get(l.sku)?.name, l.deposit, l.opNumber),
  );
  const known = lots.filter((l) => l.cost != null);
  const places = new Set(lots.map((l) => l.owner + '-' + l.account + '-' + l.deposit));
  const stockScope = {
    products: new Set(lots.map((l) => l.sku)).size,
    warehouses: places.size,
    lots: lots.length,
  };
  const stockTotals = {
    quantity: sum(lots),
    withoutCost: data.admin ? sum(lots) - sum(known) : 0,
    pending: pending.length + alert.length,
    value: cost(known),
  };
  const averageUnitCost = stockTotals.value != null && sum(known) ? stockTotals.value / sum(known) : null;
  const hasAttention = stockTotals.withoutCost > 0 || stockTotals.pending > 0;
  return (
    <div className="ops-page">
      <div className="ops-header">
        <div>
          <h1 className="ops-title">Estoque</h1>
          <p className="text-muted-foreground">
            Controle entradas, custos e disponibilidade dos produtos acabados.
          </p>
        </div>
        {actions}
      </div>
      <Tabs
        value={params.get('tab') === 'geral' ? 'geral' : 'local'}
        onValueChange={(v) => {
          const q = new URLSearchParams(params.toString());
          q.delete('tab');
          if (v === 'geral') q.set('tab', v);
          window.history.replaceState(null, '', '/estoque' + (q.size ? '?' + q : ''));
        }}
      >
        <div className="ops-row">
          <TabsList>
            <TabsTrigger value="local">Estoque</TabsTrigger>
            <TabsTrigger value="geral">Visão geral</TabsTrigger>
          </TabsList>
          <span className="text-xs text-muted-foreground">
            {data.preview ? 'Teste local · ' : ''}Saldos do Bling em Visão geral
          </span>
        </div>
        <TabsContent value="local" className="mt-4 space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryCard
              title="Unidades em estoque"
              icon={<Package className="h-4 w-4 text-muted-foreground" />}
              value={Number(stockTotals.quantity)}
            >
              {<p className="text-xs text-muted-foreground">em {Number(stockScope.products)} produto(s)</p>}
            </SummaryCard>
            {data.admin && (
              <SummaryCard
                title="Valor pelo custo"
                icon={<DollarSign className="h-4 w-4 text-emerald-600" />}
                value={<span className="text-emerald-600">{money(stockTotals.value)}</span>}
              >
                {averageUnitCost !== null && (
                  <p className="text-xs text-muted-foreground">média {money(averageUnitCost)} por un.</p>
                )}
              </SummaryCard>
            )}
            <SummaryCard
              title="Onde está"
              icon={<Warehouse className="h-4 w-4 text-muted-foreground" />}
              value={`${Number(stockScope.warehouses)} ${stockScope.warehouses === 1 ? 'depósito' : 'depósitos'}`}
            >
              {
                <p className="text-xs text-muted-foreground">
                  {Number(stockScope.lots)} {stockScope.lots === 1 ? 'lote' : 'lotes'} com saldo
                </p>
              }
            </SummaryCard>
            <SummaryCard
              title="Precisa de atenção"
              icon={
                <AlertTriangle
                  className={cn('h-4 w-4', hasAttention ? 'text-amber-600' : 'text-muted-foreground')}
                />
              }
              className={cn(hasAttention && 'border-amber-300', onlyMissingCost && 'ring-2 ring-primary/30')}
              value={
                stockTotals.withoutCost > 0 ? (
                  <span className="text-amber-600">{Number(stockTotals.withoutCost)} un. sem custo</span>
                ) : stockTotals.pending > 0 ? (
                  <span className="text-amber-600">{stockTotals.pending} pendência(s)</span>
                ) : (
                  <span className="text-muted-foreground">Tudo certo</span>
                )
              }
            >
              {stockTotals.withoutCost > 0 && stockTotals.pending > 0 && (
                <p className="text-xs text-muted-foreground">{stockTotals.pending} pendência(s) de estoque</p>
              )}
              {data.admin && !hasAttention && (
                <p className="text-xs text-muted-foreground">Nenhuma unidade sem custo</p>
              )}
              {(stockTotals.withoutCost > 0 || onlyMissingCost) && (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  aria-pressed={onlyMissingCost}
                  onClick={() => setOnlyMissingCost((value) => !value)}
                >
                  {onlyMissingCost ? 'Mostrar tudo' : 'Ver na lista'}
                </Button>
              )}
            </SummaryCard>
          </div>{' '}
          <section className="ops-panel overflow-hidden rounded-lg shadow-none">
            <div className="ops-row p-6 border-b">
              <div>
                <h2 className="text-2xl font-semibold leading-none tracking-tight">Produtos em estoque</h2>
                <p className="text-sm text-muted-foreground">{rows.size} registros no recorte atual</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {searchBox}
                <Button variant="outline" aria-expanded={expanded} onClick={() => open(!expanded)}>
                  <Filter />
                  Filtros{depot ? ' · Dep. ' + depot : source ? ' •' : ''}
                </Button>
                {data.manage && (
                  <Button
                    variant="outline"
                    disabled={!rows.size}
                    onClick={() =>
                      go(
                        'Imprimir',
                        '',
                        '',
                        [...rows.values()].flat().map((l) => l.code),
                      )
                    }
                  >
                    <Printer />
                    Etiquetas
                  </Button>
                )}
                <Menu>
                  <Trigger asChild>
                    <Button variant="outline" size="icon" aria-label="Colunas" title="Colunas">
                      <Columns3 />
                    </Button>
                  </Trigger>
                  <Content>
                    {columns.map((c) => (
                      <Check
                        key={c}
                        checked={show(c)}
                        onCheckedChange={(v) => hide(v ? hidden.filter((k) => k !== c) : [...hidden, c])}
                        onSelect={(e) => e.preventDefault()}
                      >
                        {c}
                      </Check>
                    ))}
                  </Content>
                </Menu>
                <label className="text-sm font-medium inline-flex items-center gap-2">
                  <Switch
                    className="order-2"
                    checked={group}
                    onCheckedChange={(v) => {
                      setGroup(v);
                      setPage(1);
                    }}
                  />
                  <span>Agrupar por produto</span>
                </label>
              </div>
            </div>
            {expanded && (
              <div className="p-4 flex flex-wrap gap-2">
                {deposits}
                <select
                  className={field + ' sm:w-auto'}
                  aria-label="Controle de estoque"
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">Todas as origens</option>
                  <option value="local">Local</option>
                  <option value="bling">Bling</option>
                </select>
              </div>
            )}
            <div className="overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Imagem</TableHead>
                    <TableHead>Produto</TableHead>
                    <TableHead>SKU</TableHead>
                    {columns
                      .slice(0, 4)
                      .filter(show)
                      .map((c) => (
                        <TableHead className="whitespace-nowrap" key={c}>
                          {c}
                        </TableHead>
                      ))}
                    <TableHead>Qtd.</TableHead>
                    {columns
                      .slice(4)
                      .filter(show)
                      .map((c) => (
                        <TableHead className="whitespace-nowrap" key={c}>
                          {c}
                        </TableHead>
                      ))}
                    <TableHead>Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((items) => {
                    const l = items[0],
                      total = cost(items),
                      multi = items.length > 1;
                    const url = '/estoque/lotes?sku=' + encodeURIComponent(l.sku) + '&deposito=' + l.deposit;
                    return (
                      <TableRow key={l.code}>
                        <TableCell>
                          <ProductThumbnail size={96} />
                        </TableCell>
                        <TableCell className="min-w-52 max-w-sm">
                          <div className="font-semibold">{products.get(l.sku)?.name ?? l.sku}</div>
                          <div className="text-xs text-muted-foreground mt-1">
                            {multi
                              ? items.length + ' lotes'
                              : 'Adicionado em ' + new Date(l.created).toLocaleDateString('pt-BR')}
                          </div>
                          <span className="inline-block mt-2 rounded-md bg-primary text-primary-foreground px-2 py-0.5 text-xs font-semibold">
                            Acabado
                          </span>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{l.sku}</TableCell>
                        {show('SN') && <TableCell>{multi ? 'Vários' : l.serial || '—'}</TableCell>}
                        {show('Depósito') && (
                          <TableCell className="whitespace-nowrap">
                            Dep. {l.deposit}
                            <small className="block text-muted-foreground">{l.account}</small>
                          </TableCell>
                        )}
                        {show('Tipo') && <TableCell>{l.owner === 'local' ? 'Local' : 'Bling'}</TableCell>}
                        {show('Lote') && (
                          <TableCell>
                            {multi ? (
                              <Link className="text-primary" href={url}>
                                {items.length} lotes
                              </Link>
                            ) : (
                              details(l)
                            )}
                          </TableCell>
                        )}
                        <TableCell className="font-semibold">{sum(items)}</TableCell>
                        {data.admin && show('Custo Unit.') && (
                          <TableCell className="whitespace-nowrap">
                            {total == null ? '—' : money(total / sum(items))}
                          </TableCell>
                        )}
                        {data.admin && show('Custo Total') && (
                          <TableCell className="whitespace-nowrap">
                            {total == null ? 'Sem custo informado' : money(total)}
                          </TableCell>
                        )}
                        <TableCell>
                          <div className="flex">
                            {!multi && print(l)}
                            <Menu>
                              <Trigger asChild>
                                <Button size="icon" variant="ghost" aria-label={'Ações de ' + l.sku}>
                                  <Ellipsis />
                                </Button>
                              </Trigger>
                              <Content align="end">
                                <Item asChild>
                                  <Link href={url}>Ver lotes</Link>
                                </Item>
                                {data.admin && (
                                  <Item asChild>
                                    <Link href={'/produtos/sku~' + encodeURIComponent(l.sku)}>Editar produto</Link>
                                  </Item>
                                )}
                                {data.manage && <Item onSelect={() => go('Histórico', l.sku)}>Histórico</Item>}
                              </Content>
                            </Menu>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {pager}
          </section>
          <details className="ops-panel p-4 text-sm">
            <summary className="cursor-pointer font-semibold">Saldos por produto, kits e divergências</summary>
            {selectedProducts.map((p) => {
              const b = balances.get(p.sku),
                qty = qtyFor(p.sku);
              return (
                <div key={p.sku} className="ops-row border-t py-3 mt-2">
                  <div>
                    <b>{p.sku}</b> · {p.name}
                    <p>
                      {p.account} · Dep. {p.deposit} · {p.owner === 'local' ? 'Local' : 'Bling'}
                    </p>
                  </div>
                  {p.transit && <span>Em trânsito · picking bloqueado</span>}
                  {p.kind === 'virtual' ? (
                    <div>
                      {p.parts?.map((i) => i.quantity + ' × ' + i.sku).join(', ')} · Capacidade compartilhada{' '}
                      {p.parts?.length
                        ? Math.min(
                            ...p.parts.map((i) =>
                              products.get(i.sku)?.transit ? 0 : Math.floor(qtyFor(i.sku) / i.quantity),
                            ),
                          )
                        : '—'}
                    </div>
                  ) : (
                    <span>{qty} em lotes</span>
                  )}
                  {p.owner === 'bling' && (
                    <div>
                      Físico {b?.physical ?? '—'} · Virtual {b?.virtual ?? '—'} {b && date(b.asOf)}
                      {b?.physical != null && p.kind === 'final' && b.physical !== qty && (
                        <p>Diferença de {b.physical - qty} un.</p>
                      )}
                    </div>
                  )}
                  <Button asChild variant="outline" size="sm">
                    <Link href={'/estoque/lotes?sku=' + encodeURIComponent(p.sku)}>Lotes</Link>
                  </Button>
                </div>
              );
            })}
          </details>
        </TabsContent>
        <TabsContent value="geral" className="mt-4">
          <EstoqueClient overview={data} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
