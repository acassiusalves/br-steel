'use client';

import * as React from 'react';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { QueueIssue, QueuePendingProduct } from '@/server/persistence/pcp-orders-contract';

const reasons: Record<QueueIssue, string> = {
  category: 'Fora da categoria',
  sheet: 'Sem ficha com roteiro',
  balance: 'Saldo não confirmado',
};

const actions: Record<QueueIssue, string> = {
  category: 'Se a fábrica produz este item, confira a categoria no Bling.',
  sheet: 'Confira a ficha ativa e as etapas do roteiro em Engenharia.',
  balance: 'Verifique o saldo do depósito Estoque no Bling.',
};

const number = new Intl.NumberFormat('pt-BR');

export default function QueuePendingProducts({ products }: { products: QueuePendingProduct[] }) {
  const [search, setSearch] = React.useState('');
  const [reason, setReason] = React.useState('');
  const query = search.trim().toLocaleLowerCase('pt-BR');
  const visible = products.filter(p =>
    (!reason || p.issues.some(issue => issue === reason)) &&
    [p.sku, p.description].some(value => value.toLocaleLowerCase('pt-BR').includes(query)));
  const unknown = products.filter(p => p.stock === null).length;
  const low = products.length - unknown;

  return (
    <details className="rounded-md border border-amber-300 bg-amber-50/40 text-sm dark:border-amber-800 dark:bg-amber-950/20">
      <summary className="cursor-pointer px-4 py-3 font-medium">
        Pendências de produção ({products.length})
        <span className="ml-2 inline-block font-normal text-muted-foreground">
          {low} com saldo baixo ou zerado · {unknown} com saldo a confirmar
        </span>
      </summary>
      <div className="space-y-3 px-4 pb-4">
        <p>Produtos vendidos no período que ficaram fora do lote. Após os ajustes, recalcule a sugestão. O cadastro do Bling pode levar até 24 horas para atualizar.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="search" aria-label="Buscar pendências por SKU ou produto" placeholder="Buscar SKU ou produto"
            className="max-w-xs bg-background" value={search} onChange={event => setSearch(event.target.value)} />
          <select aria-label="Filtrar pendências por motivo" value={reason} onChange={event => setReason(event.target.value)}
            className="h-10 max-w-full rounded-md border border-input bg-background px-3">
            <option value="">Todos os motivos</option>
            {Object.entries(reasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <span role="status" className="text-muted-foreground">{visible.length} de {products.length}</span>
        </div>
        {visible.length ? (
          <div className="max-h-96 overflow-auto rounded-md border bg-background">
            <Table aria-label="Pendências de produção">
              <TableHeader><TableRow>
                <TableHead>SKU e produto</TableHead>
                <TableHead className="text-right">Vendidos</TableHead>
                <TableHead className="text-right">Saldo</TableHead>
                <TableHead className="text-right">Mínimo</TableHead>
                <TableHead>Motivo e orientação</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {visible.map(p => (
                  <TableRow key={p.sku}>
                    <TableCell className="min-w-40 max-w-xs break-words">
                      <strong className="block font-mono">{p.sku}</strong>
                      {p.description !== p.sku && <span className="block">{p.description}</span>}
                      <span className="text-xs text-muted-foreground">{p.category ?? 'Sem categoria'}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{number.format(p.sold)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{p.stock === null ? 'A confirmar' : number.format(p.stock)}</TableCell>
                    <TableCell className="text-right tabular-nums">{number.format(p.min)}</TableCell>
                    <TableCell className="min-w-60">
                      <ul className="space-y-2">
                        {p.issues.map(issue => (
                          <li key={issue}>
                            <span className="block font-medium">{reasons[issue]}</span>
                            <span className="text-muted-foreground">{actions[issue]}</span>
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : <p>Nenhum produto corresponde aos filtros.</p>}
      </div>
    </details>
  );
}
