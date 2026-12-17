import type { Command, Overview, Movement } from '@/lib/finished/model';
export type Props = {
  data: Overview;
  save: (cmd: Command) => Promise<Movement | undefined>;
  sku: string;
  select: (sku: string) => void;
};
export const money = (n?: number) =>
  n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const date = (s: string) => new Date(s).toLocaleString('pt-BR');
export const api = '/api/operations/finished';
export const field = 'h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm font-normal';
export function Field({
  name,
  label,
  initial,
  required = true,
  type = 'text',
  min = 1,
  max,
  step = 1,
  placeholder,
}: {
  name: string;
  label: string;
  initial?: string | number;
  required?: boolean;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <input
        className={field}
        name={name}
        required={required}
        defaultValue={initial}
        type={type}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        maxLength={150}
      />
    </label>
  );
}
export const val = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
export function ProductPicker({ data, sku, select }: Pick<Props, 'data' | 'sku' | 'select'>) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      Produto ou semiacabado
      <select className={field} value={sku} required onChange={(e) => select(e.target.value)}>
        <option value="">Selecione o SKU</option>
        {data.products
          .filter((p) => p.kind === 'final')
          .map((p) => (
            <option key={p.sku} value={p.sku}>
              {p.sku} · {p.name}{p.semiAccount && ' · Semiacabado'} · {p.owner === 'local' ? 'Local' : 'Bling'} · Dep. {p.deposit}
            </option>
          ))}
      </select>
    </label>
  );
}
export function Destination({ owner, deposit }: { owner?: string; deposit?: number }) {
  return (
    <>
      <label className="grid gap-1.5 text-sm font-medium">
        Controle do saldo
        <select className={field} name="owner" defaultValue={owner}>
          <option value="bling">Bling</option>
          <option value="local">Local</option>
        </select>
      </label>
      <Field label="ID do depósito" name="deposit" type="number" initial={deposit} />
    </>
  );
}
