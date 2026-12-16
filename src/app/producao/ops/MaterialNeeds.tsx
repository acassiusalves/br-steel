'use client';

import { MaterialControls } from './MaterialControls';
import { useEffect, useState } from 'react';
import { Boxes, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fetchOperation } from '@/lib/operation-client';
import type { NeedsQuery, NeedsReport } from '@/lib/pcp/material-needs';

const qty = new Intl.NumberFormat('pt-BR', { maximumSignificantDigits: 12 });
const amount = (value: number | null, unit: string) => value == null ? '—' : qty.format(value) + ' ' + unit;

function Report({ data, refresh }: { data: NeedsReport; refresh: () => void }) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const missing = data.rows.filter(r => r.missing != null && r.missing > 0);
  const unknown = data.rows.filter(r => r.missing == null);
  if (!data.orderCount) return <p className="text-sm text-muted-foreground">Nenhuma OP a produzir ou em produção.</p>;
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span>{data.orderCount} OP(s) · {data.rows.length} insumo(s)</span>
        {missing.length > 0 && <strong className="text-destructive">{missing.length} em falta</strong>}
        {unknown.length > 0 && <span className="font-medium text-amber-700">{unknown.length} sem saldo confirmado</span>}
        {!missing.length && !unknown.length && !data.incomplete.length && <strong className="text-emerald-700">Estoque suficiente</strong>}
        {!!missing.length && <label className="ml-auto flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} />Somente em falta
        </label>}
      </div>
      {!!data.incomplete.length && <div className="max-h-36 overflow-auto rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        <p className="font-medium">{data.rows.length ? 'Cálculo parcial' : 'Sem previsão de consumo'}</p>
        {data.incomplete.map((line, i) => <p key={i}>{line}</p>)}
      </div>}
      {data.legacy && <p className="text-xs text-muted-foreground">Para OPs antigas sem receita salva, o cálculo usa a ficha atual.</p>}
      {data.rows.length > 0 && <Table>
        <TableHeader><TableRow>
          <TableHead>Insumo</TableHead><TableHead>Origem do saldo</TableHead>
          <TableHead className="text-right">Necessário</TableHead><TableHead className="text-right">Físico</TableHead><TableHead className="text-right">Livre</TableHead>
          <TableHead className="text-right">Falta</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {(onlyMissing ? missing : data.rows).map(row => <TableRow key={JSON.stringify([row.sku, row.unit])}>
            <TableCell className="min-w-48">
              <p className="font-medium">{row.name}</p>
              <p className="font-mono text-xs text-muted-foreground">{row.sku}</p>
              <details className="mt-1 text-xs text-muted-foreground">
                <summary className="cursor-pointer">Consumo por OP ({row.usage.length})</summary>
                {row.usage.map((part, i) => <p key={i} className="mt-1">{part.label} · {amount(part.quantity, row.unit)}</p>)}
              </details>
            </TableCell>
            <TableCell className="min-w-36 text-sm">{row.source}
              {row.asOf && <p className="text-xs text-muted-foreground">{new Date(row.asOf).toLocaleString('pt-BR')}</p>}
              {row.issue && <p className="text-xs text-amber-700">{row.issue}</p>}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{amount(row.needed, row.unit)}
              {!!row.consumed && <p className="text-xs text-muted-foreground">Usado {qty.format(row.consumed)}</p>}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{amount(row.available, row.unit)}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{amount(row.free ?? null, row.unit)}
              {!!row.reserved && <p className="text-xs text-muted-foreground">Reserva {qty.format(row.reserved)}</p>}
              {!!row.pendingMirror && <p className="text-xs text-amber-700">A conferir {qty.format(row.pendingMirror)}</p>}
            </TableCell>
            <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">
              {row.missing == null ? <span className="text-amber-700">A conferir</span> : row.missing > 0
                ? <span className="text-destructive">{amount(row.missing, row.unit)}</span>
                : <span className="text-emerald-700">Atendido</span>}
            </TableCell>
          </TableRow>)}
        </TableBody>
      </Table>}
      {data.controls?.map(order => <MaterialControls key={order.id} order={order} refresh={refresh} />)}
      {data.warnings.map((w, i) => <p key={i} className="text-xs text-muted-foreground">{w}</p>)}
    </div>
  );
}

export function MaterialNeeds({ query }: { query: NeedsQuery }) {
  const [version, refresh] = useState(0);
  const request = JSON.stringify({ action: 'materials', data: query });
  const key = version + request;
  const [state, setState] = useState<{ key: string; report?: NeedsReport; error?: string }>();
  const preview = query.scope === 'preview';
  useEffect(() => {
    const update = () => { if (!document.hidden) refresh(v => v + 1); };
    document.addEventListener('visibilitychange', update);
    const interval = window.setInterval(update, 300_000);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.clearInterval(interval);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchOperation<NeedsReport>('/api/operations/production-orders', {
        method: 'POST', body: request, headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      }).then(({ data }) => {
        if (!controller.signal.aborted) setState({ key, report: data });
      }).catch(error => {
        if (!controller.signal.aborted) setState({ key, error: error.message || 'Falha ao calcular os insumos.' });
      });
    }, preview ? 450 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [request, key, preview]);
  const loading = state?.key !== key;
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">Necessidade de insumos</h3>
          <p className="text-xs text-muted-foreground">
            {query.scope === 'open' ? 'OPs a produzir e em produção. ' : query.scope === 'order' ? 'Inclui as OPs das partes. ' : ''}
            O saldo livre desconta reservas e baixas a conferir. A falta considera a reserva da própria OP.
          </p>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={() => refresh(v => v + 1)}>
          <RefreshCw className="mr-2 h-4 w-4" />Atualizar
        </Button>
      </div>
      {loading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />Calculando insumos…</p> :
        state.report ? <Report data={state.report} refresh={() => refresh(v => v + 1)} /> : <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    </section>
  );
}

export function MaterialDialog({ title, query }: { title: string; query: NeedsQuery }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Boxes className="mr-1 h-4 w-4" />Insumos</Button>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {open && <MaterialNeeds query={query} />}
      </DialogContent>
    </Dialog>
  );
}
