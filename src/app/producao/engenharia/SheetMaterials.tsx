'use client';

import { useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supplyTags } from '@/lib/finished/classification';
import { componentTotal, validSheetQuantity } from '@/lib/pcp/sheet-materials';
import type { SheetCatalog, SheetInput, SheetMaterial } from '@/server/persistence/pcp-engineering-contract';

const field = 'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm';
const number = new Intl.NumberFormat('pt-BR', { maximumSignificantDigits: 10 });
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function matches(item: { sku: string; name: string }, query: string) {
  return normalize(item.sku + ' ' + item.name).includes(normalize(query));
}

export function ProductLookup({ catalog, select }: {
  catalog: SheetCatalog;
  select: (product: Pick<SheetInput, 'sku' | 'name'>) => void;
}) {
  const [query, setQuery] = useState('');
  const results = query.trim() ? catalog.products.filter(p => matches(p, query)) : [];
  return (
    <div className="space-y-1">
      <label className="text-sm font-medium" htmlFor="sheet-product">Buscar produto ou semiacabado</label>
      <div className="relative">
        <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
        <Input id="sheet-product" className="pl-9" placeholder="Digite o SKU ou o nome para preencher a ficha"
          value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      {query.trim() && <div className="max-h-40 divide-y overflow-auto rounded-md border text-sm">
        {results.slice(0, 40).map(p => (
          <button type="button" className="block w-full p-2 text-left hover:bg-muted" key={p.sku}
            onClick={() => { select({ sku: p.sku, name: p.name }); setQuery(''); }}>
            <strong className="mr-2">{p.sku}</strong> {p.name}{p.semi && ' · Semiacabado'}
          </button>
        ))}
        {!results.length && <p className="p-2 text-muted-foreground">Nenhum produto encontrado.</p>}
        {results.length > 40 && <p className="p-2 text-muted-foreground">Refine a busca para ver os outros produtos.</p>}
      </div>}
    </div>
  );
}

export function SheetMaterials({ sheet, catalog, operationName, change, isAdmin }: {
  sheet: SheetInput;
  catalog: SheetCatalog | null;
  operationName: Map<string, string>;
  change: (rows: SheetMaterial[]) => void;
  isAdmin: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const rows = sheet.materials ?? [];
  const update = (i: number, patch: Partial<SheetMaterial>) =>
    change(rows.map((m, j) => i === j ? { ...m, ...patch } : m));
  const options = (catalog?.materials ?? []).filter(m => m.sku !== sheet.sku.trim() && matches(m, query) &&
    (!tag || (tag === 'semi' ? m.semi : tag === 'none' ? !m.semi && !m.tags.length : m.tags.some(t => t === tag))));
  const base = sheet.baseQuantity;
  return (
    <section className="space-y-3 border-y py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Materiais da ficha ({rows.length})</h3>
          <p className="text-xs text-muted-foreground">
            {validSheetQuantity(base) && <>Consumo para {number.format(base)} {base === 1 ? 'unidade' : 'unidades'}. </>}
            Salvar a ficha não movimenta o estoque.
          </p>
        </div>
        {isAdmin && <Button size="sm" variant={adding ? 'outline' : 'default'} disabled={!catalog || rows.length >= 200}
          aria-expanded={adding} onClick={() => setAdding(!adding)}>
          {!adding && <Plus className="mr-1 h-4 w-4" />}{adding ? 'Fechar busca' : 'Adicionar material'}
        </Button>}
      </div>
      {adding && catalog && <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Buscar material" className="h-9 min-w-36 flex-1 bg-background" placeholder="Busque um insumo ou semiacabado"
            value={query} onChange={e => setQuery(e.target.value)} />
          <select className={field + ' sm:w-48'} aria-label="Tipo ou tag do material" value={tag} onChange={e => setTag(e.target.value)}>
            <option value="">Todos os materiais</option>
            <option value="semi">Semiacabados</option>
            {supplyTags.map(t => <option key={t}>{t}</option>)}
            <option value="none">Sem tag</option>
          </select>
        </div>
        <p className="text-xs text-muted-foreground" role="status">{options.length} material(is) encontrado(s)
          {catalog.excluded > 0 && <> · {catalog.excluded} cadastro(s) com vínculo pendente</>}</p>
        <div className="max-h-48 divide-y overflow-auto rounded-md bg-background">
          {options.map(m => {
            const used = rows.filter(r => r.sku === m.sku);
            const component = m.semi && !used.length ? componentTotal(sheet, m.sku) : 0;
            const firstFree = [null, ...sheet.steps.map(s => s.operationId)].find(id => !used.some(r => r.operationId === id));
            return (
              <button type="button" key={m.ref} aria-label={'Adicionar ' + m.sku}
                className="flex w-full items-center justify-between gap-2 p-2 text-left text-sm hover:bg-muted disabled:opacity-60"
                disabled={firstFree === undefined || rows.length >= 200}
                onClick={() => {
                  change([...rows, { ref: m.ref, name: m.name, sku: m.sku, unit: m.unit, plannedCost: m.referenceCost && m.referenceCost > 0 ? m.referenceCost : undefined, quantity: component || 1, operationId: firstFree ?? null }]);
                  setQuery(''); setAdding(false);
                }}>
                <span>{m.name}<span className="block text-xs text-muted-foreground">{[m.sku, m.unit, m.semi && 'Semiacabado', component ? 'Na estrutura · ' + number.format(component) + ' por base' : '', ...m.tags].filter(Boolean).join(' · ')}</span></span>
                {firstFree === undefined ? 'Adicionado' : used.length ? 'Outra etapa' : <Plus className="h-4 w-4 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </div>}
      {!rows.length && !adding && <p className="text-sm text-muted-foreground">Nenhum material vinculado.</p>}
      {rows.map((m, i) => {
        const item = catalog?.materials.find(c => c.ref === m.ref);
        const stale = catalog && (!item || item.sku !== m.sku || (item.unit && item.unit !== m.unit));
        return (
          <div key={m.ref + i} className="grid grid-cols-2 items-start gap-3 rounded-md border p-3 md:grid-cols-[minmax(0,1fr)_7rem_5rem_15rem_2rem]">
            <div className="col-span-2 break-words text-sm md:col-span-1">
              <p className="font-medium">{m.name}</p>
              <p className="text-xs text-muted-foreground">{[m.sku, ...(item?.semi ? ['Semiacabado'] : item?.tags ?? [])].join(' · ')}</p>
              {item?.semi && componentTotal(sheet, m.sku) > 0 && <p className="text-xs text-muted-foreground">
                Estrutura de corte · {number.format(componentTotal(sheet, m.sku))} por base. A OP reserva a peça ao ser liberada.
              </p>}
              {stale && <p className="text-xs text-destructive">Vínculo ou unidade alterada. Selecione o material novamente.</p>}
            </div>
            <label className="space-y-1 text-xs">Quantidade
              <Input type="number" className="h-9" aria-label={'Quantidade de ' + m.sku} min="0.00001" step="0.00001"
                value={m.quantity || ''} onChange={e => update(i, { quantity: Number(e.target.value) })} />
            </label>
            <label className="space-y-1 text-xs">Unidade
              <Input className="h-9" aria-label={'Unidade de ' + m.sku} maxLength={20} readOnly={!item || !!item.unit}
                value={m.unit} onChange={e => update(i, { unit: e.target.value })} />
            </label>
            <label className="space-y-1 text-xs">Operação
              <select aria-label={'Operação de ' + m.sku} className={field} title={operationName.get(m.operationId ?? '')} value={m.operationId ?? ''}
                onChange={e => update(i, { operationId: e.target.value || null })}>
                <option value="">Geral</option>
                {sheet.steps.map(s => <option key={s.operationId} value={s.operationId}>{operationName.get(s.operationId)}</option>)}
              </select>
            </label>
            {isAdmin && <Button size="icon" variant="ghost" className="mt-4 h-8 w-8 justify-self-end" aria-label={'Remover ' + m.sku}
              onClick={() => change(rows.filter((_, j) => i !== j))}><Trash2 className="h-4 w-4" /></Button>}
            {isAdmin && <div className="col-span-full flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs">Preço previsto (R$/{m.unit || 'un.'})
                <Input type="number" className="h-8 w-32" min="0.00000001" step="any" placeholder="Pendente"
                  aria-label={'Preço previsto de ' + m.sku} value={m.plannedCost ?? ''}
                  onChange={e => update(i, { plannedCost: e.target.value === '' ? undefined : Number(e.target.value) })} />
              </label>
              {!stale && item?.referenceCost != null && item.referenceCost > 0 &&
                <Button size="sm" variant="outline" aria-label={'Usar custo de ' + m.sku}
                  onClick={() => update(i, { plannedCost: item.referenceCost })}>
                  Usar custo de {item.referenceCost.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 8 })}
                </Button>}
            </div>}
            {validSheetQuantity(base) && validSheetQuantity(m.quantity) && m.unit &&
              <p className="col-span-full text-xs text-muted-foreground">{number.format(m.quantity / base)} {m.unit} por unidade produzida</p>}
          </div>
        );
      })}
    </section>
  );
}
