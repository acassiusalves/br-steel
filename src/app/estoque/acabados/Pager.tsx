import { Button } from '@/components/ui-v2/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';
export function Pager({
  page,
  total,
  size,
  set,
  resize,
}: {
  page: number;
  total: number;
  size: number;
  resize?: (size: number) => void;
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
      {resize && (
        <label>
          Linhas por página{' '}
          <select className="p-1 border rounded" value={size} onChange={(e) => resize(Number(e.target.value))}>
            {[10, 25, 50, 100].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      )}
      {(resize || pages > 1) && (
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
