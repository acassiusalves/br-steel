import { Fragment, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ChevronDown, Copy, Check, Package, Pencil, Ellipsis } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu as Menu,
  DropdownMenuContent as Content,
  DropdownMenuItem as Item,
  DropdownMenuTrigger as Trigger,
} from '@/components/ui/dropdown-menu';
import { CatalogDetails, type createIndex } from './operational-catalog';
import { money } from '../estoque/acabados/controls';
import type { Overview } from '@/lib/finished/model';
import type { BrSteelProduct as Product } from '@/types/brsteel-product';

type Props = {
  info?: Overview;
  index: ReturnType<typeof createIndex>;
  rows: Product[];
  grouped: boolean;
  selected: Set<string>;
  setSelected: (ids: Set<string>) => void;
  edit: (sku: string) => void;
  details: (p: Product) => void;
  associate: (p: Product) => void;
  stats: Map<string, { totalListings: number; kitListings: number; associatedSkus: string[] }>;
};
export function ProductGrid({
  info,
  index,
  rows,
  grouped,
  selected,
  setSelected,
  edit,
  details,
  associate,
  stats,
}: Props) {
  const [expanded, expand] = useState('');
  const [copied, copy] = useState('');
  const all = rows.length > 0 && rows.every((p) => selected.has(p.id));
  const toggle = (items: Product[], checked: boolean) => {
    const next = new Set(selected);
    for (const p of items)
      if (checked) next.add(p.id);
      else next.delete(p.id);
    setSelected(next);
  };
  const group = (p: Product) => index.get(p.sku)?.p?.group || p.productType || 'Sem grupo';
  return (
    <div className="overflow-auto">
      <table className="ops-grid">
        <thead>
          <tr>
            <th className="w-10">
              <input
                type="checkbox"
                aria-label="Selecionar página"
                checked={all}
                onChange={(e) => toggle(rows, e.target.checked)}
              />
            </th>
            <th aria-label="Expandir" />
            <th>Produto</th>
            <th>Vínculos</th>
            <th>Indicadores</th>
            <th className="text-right">Saldo</th>
            {info?.admin && <th className="text-right">Custo médio</th>}
            <th className="text-right">Ações</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((product, i) => {
            const { sku, id } = product;
            const r = index.get(sku),
              b = r?.b;
            const stat = stats.get(sku);
            const opened = expanded === id;
            const canEdit = info?.admin && !r?.conflict && !b?.ambiguous && !b?.unkeyed;
            const show = () => expand(opened ? '' : id);
            const name = b?.name || r?.p?.name || product.productType || sku;
            const Chevron = opened ? ChevronDown : ChevronRight;
            return (
              <Fragment key={id}>
                {grouped && (!i || group(rows[i - 1]) !== group(product)) && (
                  <tr className="bg-muted">
                    <td className="font-semibold" colSpan={8}>
                      {group(product)}
                    </td>
                  </tr>
                )}
                <tr className={selected.has(id) ? 'bg-blue-50' : ''}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={'Selecionar ' + sku}
                      checked={selected.has(id)}
                      onChange={(e) => toggle([product], e.target.checked)}
                    />
                  </td>
                  <td className="!px-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      onClick={show}
                      aria-expanded={opened}
                      aria-label={'Expandir ' + sku}
                    >
                      <Chevron />
                    </Button>
                  </td>
                  <td>
                    <div className="flex items-center gap-3 min-w-64 max-w-md">
                      <div className="grid size-11 shrink-0 place-items-center rounded-md border bg-muted text-muted-foreground">
                        <Package size={21} strokeWidth={1.5} />
                      </div>
                      <div className="min-w-0">
                        <button
                          className="text-left font-medium line-clamp-2 hover:text-primary hover:underline"
                          title={name}
                          onClick={() => (canEdit ? edit(sku) : show())}
                        >
                          {name}
                        </button>
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          {sku}
                          {!b?.unkeyed && !b?.ambiguous && (
                            <button
                              aria-label={'Copiar SKU ' + sku}
                              className="p-1 hover:text-primary"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(sku);
                                  copy(id);
                                  setTimeout(() => copy(''), 1500);
                                } catch {
                                  window.prompt('Copiar SKU', sku);
                                }
                              }}
                            >
                              {copied === id ? <Check size={13} /> : <Copy size={13} />}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="flex gap-1">
                      <button
                        className={
                          'rounded-md px-2 py-1 text-xs font-medium ' +
                          (b?.active ? 'bg-emerald-50 text-emerald-800' : 'bg-muted text-muted-foreground')
                        }
                        onClick={show}
                        title={b ? 'ID ' + b.id : r?.label}
                      >
                        {b ? 'Bling' : r?.label || 'Detalhes'}
                      </button>
                      {!!product.sourceSheets.length && (
                        <button
                          className="rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap bg-yellow-100 text-yellow-900"
                          onClick={() => associate(product)}
                          title="Associar SKUs de anúncios"
                        >
                          ML · {stat?.totalListings ?? 0}
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    <span className="text-xs whitespace-nowrap">
                      {b?.status ? r?.label : b?.active ? 'Ativo' : r?.label || 'Sem vínculo'}
                    </span>
                    {r?.low && <small>Estoque baixo</small>}
                    {!!r?.production && <small>{r.production} em produção</small>}
                    {!!stat?.kitListings && <small>{stat.kitListings} kits</small>}
                    {r?.p && <small>{r.total} em lotes</small>}
                  </td>
                  <td className="text-right font-medium">
                    <button onClick={show} title="Ver composição do saldo">
                      {r?.stock ?? '—'}
                    </button>
                    <small>{b?.locations ? 'Virtual' : r?.p?.owner === 'local' ? 'Local' : 'Virtual'}</small>
                  </td>
                  {info?.admin && (
                    <td className="text-right whitespace-nowrap" title="Média ponderada das entradas com custo">
                      {money(r?.avg)}
                    </td>
                  )}
                  <td>
                    <div className="flex justify-end">
                      {canEdit && (
                        <Button aria-label={'Editar ' + sku} variant="ghost" size="icon" onClick={() => edit(sku)}>
                          <Pencil />
                        </Button>
                      )}
                      <Menu>
                        <Trigger asChild>
                          <Button variant="ghost" size="icon" aria-label={'Mais ações de ' + sku}>
                            <Ellipsis />
                          </Button>
                        </Trigger>
                        <Content align="end">
                          <Item onSelect={show}>Saldo e custos</Item>
                          {!!product.sourceSheets.length && (
                            <>
                              <Item onSelect={() => details(product)}>Ficha técnica</Item>
                              <Item onSelect={() => associate(product)}>Vincular anúncios</Item>
                            </>
                          )}
                          {r?.p && (
                            <>
                              <Item asChild>
                                <Link href={'/estoque/lotes?sku=' + encodeURIComponent(sku)}>Ver lotes</Link>
                              </Item>
                              {info?.manage && r.total > 0 && (
                                <Item asChild>
                                  <Link href={'/etiquetas?sku=' + encodeURIComponent(sku)}>
                                    Imprimir etiquetas
                                  </Link>
                                </Item>
                              )}
                            </>
                          )}
                        </Content>
                      </Menu>
                    </div>
                  </td>
                </tr>
                {opened && (
                  <tr>
                    <td colSpan={8} className="!p-0">
                      {info ? (
                        <CatalogDetails info={info} index={index} sku={sku} />
                      ) : (
                        <Button variant="ghost" onClick={() => details(product)}>
                          Ver ficha técnica
                        </Button>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
