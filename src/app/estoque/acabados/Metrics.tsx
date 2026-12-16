import { Boxes, CircleDollarSign, Warehouse, TriangleAlert } from 'lucide-react';
export function Metrics({ values }: { values: [string, string | number, string][] }) {
  const icons = [Boxes, CircleDollarSign, Warehouse, TriangleAlert];
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {values.map(([label, n, desc], i) => {
        const Icon = icons[i];
        return (
          <div key={label} className="ops-panel p-5">
            <div className="ops-row text-sm font-medium">
              {label}
              <Icon className="text-muted-foreground" size={17} />
            </div>
            <p className={'my-1 text-2xl font-bold ' + ['', 'text-emerald-700', '', 'text-amber-700'][i]}>{n}</p>
            <p className="text-xs text-muted-foreground">{desc}</p>
          </div>
        );
      })}
    </div>
  );
}
