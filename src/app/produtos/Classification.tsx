'use client';
import { useState } from 'react';
import { Tags } from 'lucide-react';
import { Button } from '@/components/ui-v2/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui-v2/dialog';
import { fetchAllOperationPages } from '@/lib/operation-client';
import { classNames, type ItemClass } from '@/lib/finished/classification';
import type { CatalogItem, Overview } from '@/lib/finished/model';
import type { SupplyRead } from '@/types/supply';
import { field } from '../estoque/acabados/controls';
import { useMovement } from '../estoque/acabados/useMovement';

export function Classify({ info, selection, done }: {
  info: Overview;
  selection?: string[];
  done: () => void;
}) {
  const [open, toggle] = useState(false);
  const [pasted, paste] = useState('');
  const [value, change] = useState<ItemClass>('supply');
  const [rows, setRows] = useState<(CatalogItem & { local?: string })[]>([]);
  const [marked, mark] = useState(new Set<number>());
  const [message, report] = useState('');
  const [loading, wait] = useState(false);
  const [version, capture] = useState(0);
  const { busy, save, error, setError } = useMovement(info, done);
  const actionLabel = value === 'unknown' ? 'Usar regra automática' : classNames[value];
  const selected = rows.filter((r) => marked.has(r.id));
  function available() {
    const registered = new Set(info.products.map((p) => p.sku));
    return info.catalog.filter((r) => !registered.has(r.sku) && !r.excludedFromInventory && !r.unkeyed && !r.ambiguous && !r.conflict);
  }
  function review(input: string) {
    paste(input);
    mark(new Set());
    setError('');
    const codes = new Set(input.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
    const matches = available().filter((r) => r.active && r.savedClassification === 'unknown' && codes.has(r.sku));
    setRows(matches);
    for (const r of matches) codes.delete(r.sku);
    const excluded = codes.size ? ' Fora da seleção por código ausente, repetido ou já classificado — ' +
      [...codes].slice(0, 8).join(', ') + (codes.size > 8 ? '…' : '') : '';
    report(matches.length + ' para revisão.' + excluded);
  }
  async function start() {
    toggle(true);
    paste('');
    setError('');
    capture(info.version);
    change('supply');
    report('');
    setRows([]);
    mark(new Set());
    const valid = available();
    if (selection) {
      const codes = new Set(selection);
      const targets = valid.filter((r) => codes.has(r.sku));
      setRows(targets);
      if (targets.length <= 500) mark(new Set(targets.map((r) => r.id)));
      if (targets.length < codes.size) report((codes.size - targets.length) +
        ' item(ns) fora da seleção por cadastro de acabado, falta de ID ou SKU ausente ou repetido.');
      return;
    }
    wait(true);
    try {
      const local = await fetchAllOperationPages<SupplyRead>('/api/operations/supplies');
      const names = new Map<string, string | null>();
      for (const r of local) {
        const code = r.codigo?.trim();
        if (code && r.nome?.trim()) names.set(code, names.has(code) ? null : r.nome);
      }
      const matches = valid.flatMap((r) => {
        const name = names.get(r.sku);
        return name && r.active && r.savedClassification === 'unknown' ? [{ ...r, local: name }] : [];
      });
      setRows(matches);
      report(matches.length + ' correspondência(s) por SKU único entre itens automáticos e insumos cadastrados. Confira os nomes antes de marcar.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível consultar os insumos.');
    } finally {
      wait(false);
    }
  }
  return <>
    <Button type="button" variant="outline" size="sm" disabled={busy || loading} onClick={start}>
      <Tags />{selection ? 'Classificar' : 'Comparar com insumos'}
    </Button>
    <Dialog open={open} onOpenChange={(v) => { if (!busy && !loading) toggle(v); }}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto bg-card">
        <DialogTitle>{selection ? 'Classificar itens' : 'Comparar com insumos'}</DialogTitle>
        <DialogDescription>
          Itens ativos são produtos por padrão. Insumos e semiacabados ficam fora do picking de vendas. A alteração vale só no BR Steel e não movimenta saldos.
        </DialogDescription>
        {!selection && <p className="text-sm">Para marcar outros itens, selecione as linhas na grade de Produtos e clique em Classificar.</p>}
        {!selection && <label className="grid gap-1 text-sm font-medium">
          Colar SKUs de insumos do Bling
          <span className="text-xs font-normal text-muted-foreground">Filtre pela tag no Bling e cole apenas a coluna de códigos, um por linha. A lista substitui as sugestões do cadastro local. Confira os itens antes de confirmar.</span>
          <textarea className="min-h-20 rounded-md border p-2 font-mono text-sm" value={pasted} rows={3} disabled={busy || loading}
            placeholder="Um SKU por linha" onChange={(e) => review(e.target.value)} />
        </label>}
        {loading && <p role="status">Consultando o cadastro de insumos…</p>}
        {message && <p className="break-words text-sm text-muted-foreground">{message}</p>}
        {!!rows.length && <>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={busy} checked={selected.length === Math.min(rows.length, 500)}
              onChange={(e) => mark(new Set(e.target.checked ? rows.slice(0,500).map((r) => r.id) : []))} />
            {rows.length > 500 ? 'Selecionar os primeiros 500' : 'Selecionar todos'} · {selected.length} de {rows.length}
          </label>
          <div className="max-h-64 divide-y overflow-auto rounded-md border">
            {rows.map((r) => <label key={r.id} className="flex items-start gap-3 p-3 text-sm">
              <input type="checkbox" className="mt-1" checked={marked.has(r.id)} disabled={busy || (!marked.has(r.id) && selected.length >= 500)}
                onChange={(e) => {const next = new Set(marked); if(e.target.checked) next.add(r.id); else next.delete(r.id); mark(next);}} />
              <span className="break-words"><strong>{r.sku}</strong> · {r.name}
                <span className="block text-xs text-muted-foreground">ID {r.id} · {classNames[r.classification ?? 'unknown']}{r.savedClassification === 'unknown' && r.active && ' · automático'}</span>
                {r.local && <span className="block">Cadastro de insumos · {r.local}</span>}
              </span>
            </label>)}
          </div>
          {selection && <label className="grid gap-1 text-sm">Classificar como
            <select value={value} className={field} disabled={busy} onChange={(e) => change(e.target.value as ItemClass)}>
              <option value="supply">Insumo</option><option value="product">Produto</option><option value="semi">Semiacabado</option>
              <option value="unknown">Usar regra automática</option>
            </select>
          </label>}
        </>}
        {selection && value === 'semi' && <p className="text-sm text-muted-foreground">
          Selecione itens simples fabricados para montagem. Consulte o saldo em Estoque → Semiacabados.
          Para controlar lotes e imprimir etiquetas, configure a origem e o depósito em Editar produto.
        </p>}
        {selection && value === 'unknown' && <p className="text-sm text-muted-foreground">
          A marcação salva, inclusive por importação de tags, será removida. Cadastros locais de insumos continuam como insumos.
        </p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {version !== info.version && <p role="alert">O estoque mudou. Feche e revise a seleção.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy || loading} onClick={() => toggle(false)}>Cancelar</Button>
          <Button disabled={busy || !selected.length || version !== info.version || selected.every((r) => r.savedClassification === value)}
            onClick={async () => {
              const items = selected.map(({ id, sku }) => ({ id, sku }));
              if (await save({ action: 'classify', items, value })) {
                toggle(false);
                if (typeof BroadcastChannel !== 'undefined') {
                  const changes = new BroadcastChannel('brsteel-catalog-classification');
                  changes.postMessage('reload');
                  changes.close();
                }
              }
            }}>{busy ? 'Salvando…' : 'Confirmar · ' + actionLabel + ' (' + selected.length + ')'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
