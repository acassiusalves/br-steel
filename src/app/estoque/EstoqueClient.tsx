'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { classNames, type ItemClass } from '@/lib/finished/classification';
import type { Overview } from '@/lib/finished/model';
import { Input } from '@/components/ui/input';
import { fetchAllOperationPages, subscribeOperation } from '@/lib/operation-client';
import type { ProductStock } from '@/types/product-stock';
import { field, date } from './acabados/controls';
import { Pager } from './acabados/Pager';
import { Metrics } from './acabados/Metrics';

type Row = ProductStock & {
  status?: string;
  locations?: { id: number; name: string; physical: number | null; virtual: number | null }[];
};
export default function EstoqueClient({ overview }: { overview: Overview }) {
  const params = useSearchParams();
  const category = params.get('classe') ?? '';
  const changeCategory = (value: string) => {
    const q = new URLSearchParams(params);
    if (value) q.set('classe', value);
    else q.delete('classe');
    window.history.replaceState(null, '', '?' + q);
  };
  const [data, setData] = useState<{ rows: Row[]; warnings: string[] }>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Ativo'),
    [deposit, setDeposit] = useState(''),
    [level, setLevel] = useState(''),
    [term, search] = useState('');
  const [page, setPage] = useState(1),
    [size, setSize] = useState(25);
  useEffect(
    () =>
      subscribeOperation(
        async () => {
          const warnings = new Set<string>();
          const rows = await fetchAllOperationPages<Row>('/api/operations/stock', (p) =>
            p.warnings.forEach((w) => warnings.add(w)),
          );
          return { rows, warnings: [...warnings] };
        },
        (result) => {
          setData(result);
          setError('');
        },
        (e) => {
          setData(undefined);
          setError(e.message);
        },
      ),
    [],
  );
  useEffect(() => setPage(1), [status, level, term, deposit, size, category]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Consultando saldos…</p>;
  const locations = new Map<number, string>();
  for (const row of data.rows) for (const d of row.locations ?? []) locations.set(d.id, d.name);
  const catalog = new Map(overview.catalog.map((item) => [item.id, item]));
  const virtualKits = new Set(overview.products.filter(p => p.kind === 'virtual').map(p => p.sku));
  const rows = data.rows.flatMap((r) => {
    const item = catalog.get(r.produto.id);
    if (item?.format === 'V' || virtualKits.has(r.produto.codigo)) return [];
    const classification: ItemClass = item?.sku === r.produto.codigo ? item.classification ?? 'unknown' : 'unknown';
    if (category && classification !== category) return [];
    if (status && r.status && r.status !== status) return [];
    if (
      ![r.produto.codigo, r.produto.id, r.produto.nome].join(' ').toLowerCase().includes(term.toLowerCase().trim())
    )
      return [];
    const local = r.locations?.find((d) => String(d.id) === deposit);
    const physical = deposit ? (local?.physical ?? null) : r.saldoFisicoTotal;
    const virtual = deposit ? (local?.virtual ?? null) : r.saldoVirtualTotal;
    const label =
      virtual == null
        ? 'Não informado'
        : virtual <= 0
          ? 'Esgotado'
          : virtual < 10
            ? 'Estoque baixo'
            : 'Em estoque';
    return level && label !== level ? [] : [{ r, physical, virtual, label, classification }];
  });
  const count = (s: string) => rows.filter((r) => r.label === s).length;
  const current = Math.max(1, Math.min(page, Math.ceil(rows.length / size)));
  return (
    <div className="space-y-6">
      <Metrics
        values={[
          ['Itens', rows.length, 'Registros filtrados'],
          ['Em estoque', count('Em estoque'), '10 ou mais unidades virtuais'],
          ['Estoque baixo', count('Estoque baixo'), 'Menos de 10 unidades disponíveis'],
          ['Esgotado', count('Esgotado'), 'Saldo virtual zero ou negativo'],
        ]}
      />
      <section className="ops-panel overflow-hidden">
        <div className="space-y-3 p-5">
          <h2 className="text-2xl font-semibold tracking-tight">Saldos do Bling</h2>
          {!overview.ledger && <p role="alert">Classificações locais indisponíveis. Atualize o estoque antes de usar o filtro.</p>}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Classificação">
            {[['', 'Todos os itens'], ['product', 'Produtos'], ['semi', 'Semiacabados'], ['supply', 'Insumos'], ['unknown', 'Sem classificação']].map(([value, title]) => (
              <button type="button" key={value} aria-pressed={value === category}
                onClick={() => changeCategory(value)}
                className="rounded-md border px-3 py-2 text-sm font-medium aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">
                {title}
              </button>
            ))}
          </div>
          {category === 'supply' && <p className="text-sm">Somente insumos classificados no BR Steel. O saldo local de Insumos é independente.</p>}
          <p className="text-sm text-muted-foreground">
            {data.warnings.join(' ') || 'Saldo físico e virtual por produto, separado das entradas locais.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              className="sm:w-72"
              value={term}
              onChange={(e) => search(e.target.value)}
              placeholder="Buscar produto, SKU ou ID"
            />
            {data.rows.some((r) => r.status) && (
              <select
                className={field + ' sm:w-auto'}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                aria-label="Cadastro"
              >
                <option value="">Todos os cadastros</option>
                {['Ativo', 'Inativo', 'Excluído'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            )}
            {!!locations.size && (
              <select
                className={field + ' sm:w-auto'}
                aria-label="Depósito"
                value={deposit}
                onChange={(e) => setDeposit(e.target.value)}
              >
                <option value="">Todos os depósitos</option>
                {[...locations].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            <select
              className={field + ' sm:w-auto'}
              aria-label="Disponibilidade"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
            >
              <option value="">Todos os saldos</option>
              {['Em estoque', 'Estoque baixo', 'Esgotado', 'Não informado'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select
              className={field + ' sm:w-auto'}
              aria-label="Linhas por página"
              value={size}
              onChange={(e) => setSize(+e.target.value)}
            >
              {[10, 25, 50, 100].map((n) => (
                <option value={n} key={n}>
                  {n} por página
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="overflow-auto">
          <table className="ops-grid">
            <thead>
              <tr>
                {['Item', 'Classificação', 'SKU', 'Físico', 'Virtual', 'Situação', 'Última leitura'].map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!rows.length && <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">Nenhum item com esses filtros.</td></tr>}
              {rows.slice((current - 1) * size, current * size).map(({ r, physical, virtual, label, classification }) => (
                <tr key={r.produto.id + '-' + r.produto.codigo}>
                  <td className="min-w-56 max-w-sm">
                    {r.produto.nome}
                    <small>
                      ID {r.produto.id} · {r.status ?? r.source}
                    </small>
                  </td>
                  <td>{classNames[classification]}</td>
                  <td>{r.produto.codigo}</td>
                  <td>{physical ?? '—'}</td>
                  <td className="font-semibold">{virtual ?? '—'}</td>
                  <td className="whitespace-nowrap">{label}</td>
                  <td>{date(r.asOf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={current} total={rows.length} size={size} set={setPage} />
      </section>
    </div>
  );
}
