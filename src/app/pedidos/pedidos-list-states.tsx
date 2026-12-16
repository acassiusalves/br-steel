'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

export function PedidosLoading() {
  return (
    <div aria-busy="true" className="space-y-3">
      <p className="text-sm text-muted-foreground">Carregando pedidos…</p>
      {Array.from({ length: 5 }, (_, i) => (
        <div
          key={i}
          className="flex h-32 items-start gap-4 rounded-xl border bg-card p-5 motion-safe:animate-pulse"
        >
          <div className="h-14 w-14 rounded-lg bg-muted" />
          <div className="flex-1 space-y-3">
            <div className="h-3 w-1/3 rounded bg-muted" />
            <div className="h-4 w-2/3 rounded bg-muted" />
            <div className="h-3 w-1/2 rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PedidosError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-red-200 bg-card p-8 text-center dark:border-red-900"
    >
      <p className="font-medium text-red-600 dark:text-red-400">Não foi possível carregar os pedidos.</p>
      <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        Tentar novamente
      </button>
    </div>
  );
}

export function PedidosEmpty({ onShowAll }: { onShowAll: (() => void) | null }) {
  return (
    <div className="py-16 text-center text-sm text-muted-foreground">
      <p>Nenhum pedido nesta fila com os filtros atuais.</p>
      {onShowAll ? (
        <button
          type="button"
          onClick={onShowAll}
          className="mt-2 font-medium text-primary hover:underline"
        >
          Ver todos os pedidos
        </button>
      ) : null}
    </div>
  );
}

type PaginationProps = { page: number; totalPages: number; onChange: (page: number) => void };

export function PedidosPagination({ page, totalPages, onChange }: PaginationProps) {
  if (totalPages <= 1) return null;
  const button =
    'inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-sm hover:bg-muted disabled:pointer-events-none disabled:opacity-50';
  return (
    <nav aria-label="Paginação" className="flex items-center justify-center gap-3">
      <button type="button" className={button} disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft className="h-4 w-4" />
        Anterior
      </button>
      <span className="text-sm text-muted-foreground">
        Página {page} de {totalPages}
      </span>
      <button
        type="button"
        className={button}
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        Próxima
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}
