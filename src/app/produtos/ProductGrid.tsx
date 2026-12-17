import { Checkbox } from '@/components/ui-v2/checkbox';
import { ProductThumbnail } from '@/components/products/product-thumbnail';
import { Table, TableHeader, TableBody, TableHead, TableCell, TableRow } from '@/components/ui-v2/table';
import { Fragment, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ChevronDown, Copy, Check, Pencil, Ellipsis } from 'lucide-react';
import { Button } from '@/components/ui-v2/button';
import {
  DropdownMenu as Menu,
  DropdownMenuContent as Content,
  DropdownMenuItem as Item,
  DropdownMenuTrigger as Trigger,
} from '@/components/ui-v2/dropdown-menu';
import { CatalogDetails, type createIndex } from './operational-catalog';
import { classNames } from '@/lib/finished/classification';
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
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <Checkbox
                aria-label="Selecionar página"
                checked={all}
                onCheckedChange={(e) => toggle(rows, e === true)}
              />
            </TableHead>
            <TableHead aria-label="Expandir" />
            <TableHead>Produto</TableHead>
            <TableHead>Vínculos</TableHead>
            <TableHead>Indicadores</TableHead>
            <TableHead className="text-right">Saldo</TableHead>
            {info?.admin && <TableHead className="text-right">Custo médio</TableHead>}
            <TableHead className="text-right">Ações</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((product, i) => {
            const { sku, id } = product;
            const r = index.get(sku),
              b = r?.b;
            const stat = stats.get(sku);
            const opened = expanded === id;
            const canEdit = info?.admin && r?.classification !== 'supply' && !r?.conflict && !b?.ambiguous && !b?.unkeyed;
            const show = () => expand(opened ? '' : id);
            const name = b?.name || r?.p?.name || product.productType || sku;
            const Chevron = opened ? ChevronDown : ChevronRight;
            return (
              <Fragment key={id}>
                {grouped && (!i || group(rows[i - 1]) !== group(product)) && (
                  <TableRow className="bg-muted">
                    <TableCell className="font-semibold" colSpan={8}>
                      {group(product)}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow data-state={selected.has(id) ? 'selected' : undefined} className="[&>td]:py-2">
                  <TableCell>
                    <Checkbox
                      aria-label={'Selecionar ' + sku}
                      checked={selected.has(id)}
                      onCheckedChange={(e) => toggle([product], e === true)}
                    />
                  </TableCell>
                  <TableCell className="!px-0">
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
                  </TableCell>
                  <TableCell>
                    <div className="flex items-start gap-3 min-w-64 max-w-md">
                      <ProductThumbnail size={48} />
                      <div className="min-w-0">
                        <button
                          className="text-left font-semibold line-clamp-2 break-words leading-snug hover:underline"
                          title={name}
                          onClick={() => (canEdit ? edit(sku) : show())}
                        >
                          {name}
                        </button>
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          <span className="font-mono">{sku}</span>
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
                        <div className="text-xs text-muted-foreground">
                          {group(product) === name
                            ? r?.p?.kind === 'virtual'
                              ? 'Kit'
                              : b?.factory
                                ? 'Linha oficial'
                                : b?.format === 'E'
                                  ? 'Kit'
                                  : ''
                            : group(product)}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className={r?.classification === 'semi' ? 'rounded bg-primary/10 px-2 py-1 text-xs font-medium text-primary' : r?.classification === 'supply' ? 'rounded bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900' : 'text-xs text-muted-foreground'}>
                        {classNames[r?.classification ?? 'unknown']}
                      </span>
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
                  </TableCell>
                  <TableCell>
                    <span className="text-xs whitespace-nowrap">
                      {b?.status ? r?.label : b?.active ? 'Ativo' : r?.label || 'Sem vínculo'}
                    </span>
                    {r?.low && <small className="block text-xs text-muted-foreground">Estoque baixo</small>}
                    {!!r?.production && (
                      <small className="block text-xs text-muted-foreground">{r.production} em produção</small>
                    )}
                    {!!stat?.kitListings && (
                      <small className="block text-xs text-muted-foreground">{stat.kitListings} kits</small>
                    )}
                    {r?.p && <small className="block text-xs text-muted-foreground">{r.total} em lotes</small>}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    <button onClick={show} title="Ver composição do saldo">
                      {r?.stock ?? '—'}
                    </button>
                    <small className="block text-xs text-muted-foreground">
                      {b?.locations ? 'Virtual' : r?.p?.owner === 'local' ? 'Local' : 'Virtual'}
                    </small>
                  </TableCell>
                  {info?.admin && (
                    <TableCell
                      className="text-right whitespace-nowrap"
                      title="Média ponderada das entradas com custo"
                    >
                      {money(r?.avg)}
                    </TableCell>
                  )}
                  <TableCell>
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
                  </TableCell>
                </TableRow>
                {opened && (
                  <TableRow>
                    <TableCell colSpan={8} className="!p-0">
                      {info ? (
                        <CatalogDetails info={info} index={index} sku={sku} />
                      ) : (
                        <Button variant="ghost" onClick={() => details(product)}>
                          Ver ficha técnica
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
