import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';
export function Pager({
  page,
  total,
  size,
  set,
}: {
  page: number;
  total: number;
  size: number;
  set: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="ops-row px-5 py-3 border-t text-sm text-muted-foreground">
      <span>
        {total
          ? (page - 1) * size + 1 + ' – ' + Math.min(page * size, total) + ' de ' + total.toLocaleString('pt-BR')
          : 'Nenhum registro encontrado.'}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Anterior"
            disabled={page <= 1}
            onClick={() => set(page - 1)}
          >
            <ChevronLeft />
          </Button>
          {page} / {pages}
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Próxima"
            disabled={page >= pages}
            onClick={() => set(page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  );
}
