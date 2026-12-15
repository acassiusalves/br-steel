import { Metrics } from './Metrics';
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
  ScanBarcode,
  Search,
  Warehouse,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  DropdownMenu as Menu,
  DropdownMenuContent as Content,
  DropdownMenuItem as Item,
  DropdownMenuTrigger as Trigger,
  DropdownMenuCheckboxItem as Check,
} from '@/components/ui/dropdown-menu';
import { notifyOperationsChanged } from '@/lib/operation-client';
import { type Lot, type Overview } from '@/lib/finished/model';
import { date, money, field, type Props } from './controls';
import { Pager } from './Pager';
import EstoqueClient from '../EstoqueClient';

const origin = { opening: 'Saldo inicial', production: 'Produção', external: 'Externa' };
const status = { pending: 'Aguardando Bling', active: 'Ativo', void: 'Anulado' };
type Go = (area: string, sku?: string, lot?: string) => void;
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
      ? items.reduce((n, l) => n + (entry ? l.quantity : l.remaining) * l.cost!, 0)
      : undefined;
  const rows = new Map<string, Lot[]>();
  for (const l of lots) {
    const key = group ? JSON.stringify([l.sku, l.owner, l.deposit, l.account]) : l.code;
    const row = rows.get(key) ?? [];
    row.push(l);
    rows.set(key, row);
  }
  const size = 25;
  const current = Math.max(1, Math.min(page, Math.ceil(rows.size / size)));
  const start = (current - 1) * size;
  const visible = [...rows.values()].slice(start, start + size);
  const columns = ['SN', 'Depósito', 'Tipo', 'Lote', ...(data.admin ? ['Custo Unit.', 'Custo Total'] : [])];
  const show = (name: string) => !hidden.includes(name);
  const searchBox = (
    <div className="relative grow sm:grow-0">
      <Search className="absolute left-3 top-3 text-muted-foreground" size={16} />
      <Input
        ref={input}
        aria-label="Buscar produto ou lote"
        placeholder={lotsPage ? 'Lote, produto, OP ou documento' : 'Buscar produto, SKU, SN ou lote'}
        className="pl-9 sm:w-[290px]"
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
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {lotsPage && (
        <Button
          variant="outline"
          onClick={() => {
            input.current?.focus();
            input.current?.select();
          }}
        >
          <ScanBarcode />
          Ler código
        </Button>
      )}
      <Button
        variant="outline"
        size="icon"
        disabled={loading}
        aria-label="Atualizar estoque"
        onClick={async () => {
          setLoading(true);
          notifyOperationsChanged();
          await refresh();
          setLoading(false);
        }}
      >
        <RefreshCw className={loading ? 'animate-spin' : ''} />
      </Button>
      {!lotsPage && (
        <Button variant="outline" onClick={() => go('Depósitos')}>
          <Warehouse />
          Depósitos
        </Button>
      )}
      {(data.canReceive || data.admin) && (
        <Button disabled={!data.ledger} onClick={() => go('Receber')}>
          <PlusCircle />
          Nova entrada
        </Button>
      )}
      {data.manage && (
        <Menu>
          <Trigger asChild>
            <Button variant="outline" size="icon" aria-label="Mais ações">
              <Ellipsis />
            </Button>
          </Trigger>
          <Content align="end">
            <Item asChild>
              <Link href="/estoque/lotes">Lotes</Link>
            </Item>
            <Item onSelect={() => go('Histórico')}>Histórico</Item>
            {data.admin &&
              ['Cadastro', 'Transferência', 'Custos'].map((a) => (
                <Item key={a} onSelect={() => go(a)}>
                  {a}
                </Item>
              ))}
          </Content>
        </Menu>
      )}
    </div>
  );
  const details = (l: Lot) => (
    <button
      className="font-medium text-primary hover:underline whitespace-nowrap"
      onClick={() => go('Detalhes', l.sku, l.code)}
    >
      {l.code}
    </button>
  );
  const print = (l: Lot) =>
    data.manage &&
    l.status === 'active' &&
    l.remaining > 0 && (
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
      <small>{l.sku}</small>
    </div>
  );
  const pager = <Pager page={current} size={size} total={rows.size} set={setPage} />;
  if (lotsPage)
    return (
      <div className="mx-auto max-w-screen-2xl space-y-5 sm:px-3">
        <Link
          className="inline-flex items-center text-sm text-muted-foreground gap-2 hover:underline"
          href="/estoque"
        >
          <ArrowLeft size={16} />
          Estoque
        </Link>
        <div className="ops-row">
          <h1 className="text-[1.75rem] font-semibold tracking-tight">Lotes de estoque</h1>
          {actions}
        </div>
        <form
          className="flex flex-wrap items-center gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const l = lots.find((l) => [l.code, l.serial].includes(term.trim()));
            if (l) go('Detalhes', l.sku, l.code);
            else setPage(1);
          }}
        >
          {searchBox}
          {deposits}
          <Button>
            <Search />
            Buscar
          </Button>
        </form>
        <section className="ops-panel overflow-hidden">
          <dl className="grid grid-cols-2 gap-3 p-4 text-sm sm:grid-cols-4">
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
            <table className="ops-grid">
              <thead>
                <tr>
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
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map(([l]) => (
                  <tr key={l.code}>
                    <td>
                      {details(l)}
                      <small>{status[l.status]}</small>
                    </td>
                    <td>
                      {l.document || '—'}
                      <small>{l.opNumber ? 'OP ' + l.opNumber : l.serial}</small>
                    </td>
                    <td>
                      Dep. {l.deposit}
                      <small>
                        {l.owner === 'local' ? 'Local' : 'Bling'} · {origin[l.origin]}
                      </small>
                    </td>
                    <td>{label(l)}</td>
                    <td>
                      {l.remaining} / {l.quantity}
                    </td>
                    {data.admin && <td className="whitespace-nowrap">{money(cost([l], true))}</td>}
                    <td>{date(l.created)}</td>
                    <td>{print(l)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
  return (
    <div className="space-y-6">
      <div className="ops-row">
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
          <Metrics
            values={[
              ['Unidades em estoque', sum(lots), lots.length + ' lotes ativos'],
              data.admin
                ? [
                    'Valor pelo custo',
                    money(cost(known)),
                    known.length + ' de ' + lots.length + ' lotes com custo',
                  ]
                : ['Produtos', new Set(lots.map((l) => l.sku)).size, 'SKUs em estoque'],
              [
                'Onde está',
                places.size + ' depósito' + (places.size === 1 ? '' : 's'),
                sum(lots.filter((l) => l.owner === 'local')) +
                  ' locais · ' +
                  sum(lots.filter((l) => l.owner === 'bling')) +
                  ' sob controle do Bling',
              ],
              [
                'Precisa de atenção',
                alert.length + pending.length,
                pending.length + ' entradas pendentes · ' + alert.length + ' SKUs para conferir',
              ],
            ]}
          />
          <section className="ops-panel overflow-hidden rounded-lg shadow-none">
            <div className="ops-row p-6 border-b">
              <div>
                <h2 className="text-xl font-semibold">Produtos em estoque</h2>
                <p className="text-sm text-muted-foreground">{rows.size} registros no recorte atual</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {searchBox}
                <Button variant="outline" aria-expanded={expanded} onClick={() => open(!expanded)}>
                  <Filter />
                  Filtros{depot ? ' · Dep. ' + depot : source ? ' •' : ''}
                </Button>
                {data.manage && (
                  <Button variant="outline" onClick={() => go('Imprimir')}>
                    <Printer />
                    Etiquetas
                  </Button>
                )}
                <Menu>
                  <Trigger asChild>
                    <Button variant="outline">
                      <Columns3 />
                      Colunas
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
                    checked={group}
                    onCheckedChange={(v) => {
                      setGroup(v);
                      setPage(1);
                    }}
                  />
                  Agrupar por produto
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
              <table className="ops-grid">
                <thead>
                  <tr>
                    <th>Produto / SKU</th>
                    {columns
                      .slice(0, 4)
                      .filter(show)
                      .map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    <th>Qtd.</th>
                    {columns
                      .slice(4)
                      .filter(show)
                      .map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((items) => {
                    const l = items[0],
                      total = cost(items),
                      multi = items.length > 1;
                    const url = '/estoque/lotes?sku=' + encodeURIComponent(l.sku) + '&deposito=' + l.deposit;
                    return (
                      <tr key={l.code}>
                        <td>{label(l)}</td>
                        {show('SN') && <td>{multi ? 'Vários' : l.serial || '—'}</td>}
                        {show('Depósito') && (
                          <td className="whitespace-nowrap">
                            Dep. {l.deposit}
                            <small>{l.account}</small>
                          </td>
                        )}
                        {show('Tipo') && <td>{l.owner === 'local' ? 'Local' : 'Bling'}</td>}
                        {show('Lote') && (
                          <td>
                            {multi ? (
                              <Link className="text-primary" href={url}>
                                {items.length} lotes
                              </Link>
                            ) : (
                              details(l)
                            )}
                          </td>
                        )}
                        <td className="font-semibold">{sum(items)}</td>
                        {data.admin && show('Custo Unit.') && (
                          <td className="whitespace-nowrap">
                            {money(total == null ? undefined : total / sum(items))}
                          </td>
                        )}
                        {data.admin && show('Custo Total') && (
                          <td className="whitespace-nowrap">{money(total)}</td>
                        )}
                        <td>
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
                                {data.admin && <Item onSelect={() => go('Cadastro', l.sku)}>Editar produto</Item>}
                                {data.manage && <Item onSelect={() => go('Histórico', l.sku)}>Histórico</Item>}
                              </Content>
                            </Menu>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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
          <EstoqueClient />
        </TabsContent>
      </Tabs>
    </div>
  );
}
