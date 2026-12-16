'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { readTagFile, reviewTags } from './bling-tags';
import type { SupplyTag } from '@/lib/finished/classification';
import type { SupplyMirror, SupplyCandidates } from '@/types/supply';
import { fetchOperation } from '@/lib/operation-client';
import { useMovement } from '../estoque/acabados/useMovement';
import { classificationChannel, mirrorUrl, type StockRow } from './mirror';

export const selectStyle = 'h-10 rounded-md border border-input bg-background px-3 text-sm';
export const qty = (n?: number | null) => n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 10 });

export function IncludeSupply({ done, codes, mirrors }: { done: () => void; codes: Set<string>; mirrors: SupplyMirror[] }) {
  const [bulk, setBulk] = useState(false);
  const [reading, setReading] = useState(false);
  const [review, setReview] = useState<ReturnType<typeof reviewTags>>();
  const [marked, mark] = useState(new Set<number>());
  const [open, toggle] = useState(false);
  const [loading, wait] = useState(false);
  const [info, setInfo] = useState<SupplyCandidates>();
  const [term, search] = useState('');
  const [item, select] = useState<SupplyCandidates['catalog'][number]>();
  const { busy, save, error, setError } = useMovement(info, () => {
    toggle(false);
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(classificationChannel);
      channel.postMessage('reload');
      channel.close();
    }
    done();
  });

  async function start(batch: boolean) {
    setBulk(batch);
    setReview(undefined);
    mark(new Set());
    select(undefined);
    setInfo(undefined);
    search('');
    setError('');
    toggle(true);
    wait(true);
    try {
      const { data } = await fetchOperation<SupplyCandidates>(mirrorUrl + '?view=candidates');
      setInfo(data);
    } catch (e) { setError((e as Error).message); }
    finally { wait(false); }
  }

  async function preview(file?: File) {
    setError('');
    setReview(undefined);
    mark(new Set());
    if (!file || !info) return;
    setReading(true);
    try {
      const report = reviewTags(await readTagFile(file), info, mirrors);
      setReview(report);
      mark(new Set(report.ready.slice(0, 500).map(r => r.id)));
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível ler a planilha.'); }
    finally { setReading(false); }
  }

  const selected: (SupplyCandidates['catalog'][number] & { tags?: SupplyTag[] })[] = bulk ? review?.ready.filter(r => marked.has(r.id)) ?? [] : item ? [item] : [];
  const parents = selected.filter(r => r.parent).length;
  const preserved = selected.filter(r => codes.has(r.sku)).length;
  const matches = info?.catalog.filter(r =>
    [r.name, r.sku, String(r.id)].some(value => value.toLowerCase().includes(term.trim().toLowerCase()))) ?? [];
  return <>
    <Button variant="outline" onClick={() => start(true)} disabled={loading}>Importar tags</Button>
    <Button variant="outline" onClick={() => start(false)} disabled={loading}>Incluir do Bling</Button>
    <Dialog open={open} onOpenChange={value => { if (!busy && !reading) toggle(value); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{bulk ? 'Importar insumos por tag' : 'Incluir insumo do Bling'}</DialogTitle>
          <DialogDescription>A classificação fica no BR Steel e exclui os insumos do picking de acabados. O Bling permanece inalterado.</DialogDescription>
        </DialogHeader>
        {bulk ? <>
          <Label className="grid gap-2">Planilha de produtos do Bling
            <Input type="file" accept=".csv,.xls,.xlsx" disabled={busy || loading || !info || reading}
              onChange={e => void preview(e.target.files?.[0])} />
          </Label>
          <p className="text-sm text-muted-foreground">Use a exportação padrão em CSV, XLS ou XLSX. A prévia reconhece <strong>INSUMO</strong> e <strong>Insumos a laser</strong>. Um código com as duas tags mantém um único saldo. O arquivo é lido neste navegador.</p>
          {(loading || reading) && <p role="status">{loading ? 'Carregando catálogo…' : 'Conferindo os códigos…'}</p>}
          {review && <>
            <div className="rounded-md border p-3 text-sm space-y-1" role="status">
              <p>{review.total} linhas · {review.countsByTag.map(({ tag, count }) => tag + ' (' + count + ')').join(' · ')}</p>
              <p><strong>{review.ready.length - review.updates} para incluir</strong> · {review.updates} para atualizar tags</p>
              <p>{review.already.length} {review.already.length === 1 ? 'já classificado' : 'já classificados'} · {review.issues.length} para revisar</p>
              {!!review.already.length && <details><summary className="cursor-pointer">Ver já classificados</summary>
                <p className="break-words">{review.already.join(', ')}</p></details>}
              {!!review.issues.length && <details><summary className="cursor-pointer">Ver pendências</summary>
                <div className="max-h-28 overflow-auto">{review.issues.map(msg => <p key={msg}>{msg}</p>)}</div></details>}
            </div>
            {!!review.ready.length && <>
              <label className="flex gap-2 items-center text-sm font-medium">
                <input type="checkbox" disabled={busy} checked={review.ready.slice(0, 500).every(r => marked.has(r.id))}
                  onChange={e => mark(new Set(e.target.checked ? review.ready.slice(0, 500).map(r => r.id) : []))} />
                {review.ready.length > 500 ? 'Selecionar os primeiros 500' : 'Selecionar todos'} · {selected.length} selecionados
              </label>
              {review.ready.length > 500 && <p className="text-sm">Confirme até 500 por vez. Importe o mesmo arquivo novamente para selecionar os demais.</p>}
              <div className="max-h-56 overflow-auto divide-y rounded-md border">
                {review.ready.map(r => <label key={r.id} className="flex items-start gap-3 p-2 text-sm hover:bg-muted">
                  <input className="mt-1" type="checkbox" checked={marked.has(r.id)}
                    disabled={busy || (!marked.has(r.id) && marked.size >= 500)}
                    onChange={e => {
                      const next = new Set(marked);
                      if (e.target.checked) next.add(r.id); else next.delete(r.id);
                      mark(next);
                    }} />
                  <span><strong>{r.sku}</strong> · {r.name}
                    <span className="block text-xs text-muted-foreground">ID {r.id} · {r.tags.join(' + ')} · {r.existing ? 'Atualizar tags' : r.parent ? 'Cadastro pai' : codes.has(r.sku) ? 'Manter controle local' : 'Espelhar do Bling'}</span>
                  </span>
                </label>)}
              </div>
              <p className="text-sm">{selected.length - parents} itens de estoque · {parents} pais fora dos totais · {preserved} {preserved === 1 ? 'ficha local preservada' : 'fichas locais preservadas'}</p>
            </>}
          </>}
        </> : <>
        <Input placeholder="Buscar por nome, SKU ou ID do Bling" value={term} onChange={e => { search(e.target.value); select(undefined); }} />
        <div className="max-h-64 overflow-y-auto rounded-md border divide-y">
          {loading ? <p className="p-4">Carregando catálogo…</p> :
            !matches.length ? <p className="p-4 text-sm">Nenhum item disponível.</p> :
            matches.slice(0, 40).map(r =>
              <button type="button" key={r.id} onClick={() => select(r)} aria-pressed={item?.id === r.id}
                className="block w-full p-3 text-left text-sm hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary">
                <span className="block font-medium">{r.name}</span>{r.sku} · ID {r.id}
              </button>)}
        </div>
        {matches.length > 40 && <p className="text-xs text-muted-foreground">Exibindo 40 de {matches.length}. Refine a busca para ver outros itens.</p>}
        {item && <p className="text-sm"><strong>{item.sku}</strong> · {item.parent ? 'Cadastro pai. Apenas as variações classificadas entram no estoque.' : codes.has(item.sku)
          ? 'O saldo local será mantido. Para usar o saldo do Bling, abra Controle após incluir.'
          : 'O saldo será espelhado do Bling. Você pode mudar a origem em Controle.'}</p>}
        </>}
        {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => toggle(false)} disabled={busy || reading}>Cancelar</Button>
          <Button disabled={busy || reading || !selected.length} onClick={() => void save({
            action: 'classify', value: 'supply', items: selected.map(({ id, sku, tags }) => ({ id, sku, tags })),
          })}>{busy ? 'Salvando…' : bulk ? 'Confirmar classificação (' + selected.length + ')' : 'Confirmar insumo'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export function SourceDialog({ row, close, done }: { row: StockRow; close: () => void; done: () => void }) {
  const { local, remote } = row;
  const current = local?.stockControl;
  const [source, choose] = useState(row.source);
  const [deposit, change] = useState(String(current?.deposit ?? ''));
  const [unit, setUnit] = useState('');
  const [saving, wait] = useState(false);
  const [error, report] = useState('');
  const reading = deposit ? remote?.locations.find(d => String(d.id) === deposit) : remote;
  const unchanged = source === row.source && (source === 'local' || deposit === String(current?.deposit ?? ''));
  const blocked = source === 'bling' && (!reading || remote?.unavailable || reading.physical == null);

  async function submit() {
    wait(true);
    report('');
    try {
      await fetchOperation(mirrorUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source, sku: row.supply.codigo, account: remote?.account ?? current?.account,
          blingId: remote?.id ?? current?.blingId, deposit: source === 'bling' && deposit ? Number(deposit) : null,
          supplyId: local?.id, revision: current?.revision ?? null, local: local?.estoqueAtual ?? null,
          unit: local ? undefined : unit.trim(),
        }),
      });
      done();
      close();
    } catch (e) { report((e as Error).message); }
    finally { wait(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-auto">
      <DialogHeader>
        <DialogTitle>Controle de estoque</DialogTitle>
        <DialogDescription>{row.supply.nome} · {row.supply.codigo}</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        {(['bling', 'local'] as const).map(mode => <button key={mode} type="button" onClick={() => choose(mode)}
          aria-pressed={mode === source} disabled={mode === 'bling' && (!remote || remote.unavailable)}
          className="rounded-md border p-3 text-left text-sm aria-pressed:border-primary aria-pressed:bg-primary/5 disabled:opacity-60">
          <strong className="block mb-1">{mode === 'bling' ? 'Bling' : 'Local'}</strong>
          {mode === 'bling' ? 'Físico ' + qty(reading?.physical) + ' · Virtual ' + qty(reading?.virtual)
            : local ? 'Saldo guardado ' + qty(local.estoqueAtual) : 'Saldo inicial 0'}
        </button>)}
      </div>
      {source === 'bling' && <Label className="grid gap-2">Depósito do Bling
        <select className={selectStyle} value={deposit} onChange={e => change(e.target.value)}>
          <option value="">Todos os depósitos</option>
          {remote?.locations.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </Label>}
      {!local && !unchanged && <Label className="grid gap-2">Unidade da nova ficha local
        <Input maxLength={20} placeholder="Ex. UN, KG ou M" value={unit} onChange={e => setUnit(e.target.value)} />
      </Label>}
      <p className="text-sm text-muted-foreground">{source === 'local'
        ? 'As entradas e saídas usarão apenas o saldo local. Nenhuma quantidade será copiada do Bling.'
        : 'O saldo físico do Bling será usado nos indicadores. As movimentações locais ficarão bloqueadas e o histórico será preservado.'}</p>
      {blocked && <p className="text-sm text-destructive">Confira o vínculo e a disponibilidade do saldo físico.</p>}
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={saving}>Cancelar</Button>
        <Button disabled={saving || unchanged || blocked || (!local && !unit.trim())} onClick={submit}>Salvar controle</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
