'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui-v2/button';

type ProductsPaginationProps = {
  page: number;
  totalPages: number;
  from: number;
  to: number;
  total: number;
  /** Ex.: "produtos" ou "grupos (492 produtos)". */
  unit: string;
  onChange: (page: number) => void;
};

export function ProductsPagination({ page, totalPages, from, to, total, unit, onChange }: ProductsPaginationProps) {
  return (
    <nav aria-label="Paginação" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <span>Mostrando {from}–{to} de {total} {unit}</span>
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
            <ChevronLeft />Anterior
          </Button>
          <span>Página {page} de {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
            Próxima<ChevronRight />
          </Button>
        </div>
      )}
    </nav>
  );
}
