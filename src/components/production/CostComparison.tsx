import type { MaterialCost } from '@/lib/pcp/material-cost';
import { consumption, measuredTime } from '@/lib/pcp/cost-dashboard';

const qty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 8 });
const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const elapsed = (ms: number) => [
  ms >= 3600000 && Math.floor(ms / 3600000) + ' h',
  ms >= 60000 && Math.floor(ms / 60000) % 60 + ' min', qty(ms % 60000 / 1000) + ' s',
].filter(Boolean).join(' ');
type Value = number | null | undefined;
function change(delta: number, format: (n: number) => string) {
  return (delta > 0 ? '+' : delta < 0 ? '−' : '') + format(Math.abs(delta));
}

export function CostComparison({ cost, preview }: { cost: MaterialCost; preview: boolean }) {
  const plan = cost.plan;
  if (!plan) return null;
  const { time } = cost;
  const planned = plan.time;
  const actualTotal = preview && !time ? undefined : cost.totalCents;
  const materialTotal = time ? cost.materialsCents : cost.totalCents;
  const difference = !preview && actualTotal != null && plan.totalCents != null ? actualTotal - plan.totalCents : undefined;
  const row = (label: string, expected: Value, actual: Value, format = money, key = label) => {
    const delta = !preview && expected != null && actual != null ? Number((actual - expected).toFixed(8)) : null;
    return <tr key={key} className="border-t">
      <th scope="row" className="py-2 pr-3 text-left font-normal">{label}</th>
      <td className="px-2">{expected == null ? '—' : format(expected)}</td>
      <td className="px-2">{actual == null ? '—' : format(actual)}</td>
      <td className="pl-2 font-medium">{delta == null ? '—' : change(delta, format)}</td>
    </tr>;
  };
  const usage = consumption(cost);
  return <section className="space-y-2 rounded-md border bg-card p-3 text-sm tabular-nums">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">Previsto × real · {plan.sheet}</h4>
      {difference != null && <strong className={difference > 0 ? 'text-destructive' : ''}>
        {difference === 0 ? 'Dentro do previsto' : change(difference, money)}
        {!!plan.totalCents && difference !== 0 && ' (' + change(difference / plan.totalCents * 100,
          n => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%') + ')'}
      </strong>}
    </div>
    <p className="text-xs text-muted-foreground">{preview
      ? 'Previsão da OP inteira. O realizado inclui as baixas e as operações concluídas até agora. Diferenças ao concluir a OP.'
      : 'Diferença = real menos previsto na abertura da OP. O custo por peça considera o rendimento após as perdas.'}</p>
    <div className="overflow-x-auto">
      <table className="w-full text-right text-xs" aria-label="Comparação de custos da OP">
        <thead className="text-muted-foreground"><tr><th className="py-2 text-left">Indicador</th><th className="px-2">Previsto</th>
          <th className="px-2">{preview ? 'Até agora' : 'Real'}</th><th className="pl-2">Diferença</th></tr></thead>
        <tbody>
          {row('Custo da OP', plan.totalCents, actualTotal)}
          {row('Por peça', plan.good && plan.totalCents != null ? plan.totalCents / plan.good : null,
            !preview && cost.good > 0 && actualTotal != null ? actualTotal / cost.good : null,
            cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 6 }))}
          {row('Insumos', plan.materialsCents, materialTotal)}
          {([['Mão de obra', 'laborCents'], ['Energia', 'energyCents'], ['Despesas indiretas', 'overheadCents']] as const)
            .map(([label, key]) => row(label, planned?.complete ? planned[key] : null, time?.complete ? time[key] : null))}
          {row('Perdas (un.)', plan.losses, cost.losses, qty)}
          {row('Aproveitadas (un.)', plan.good, preview ? null : cost.good, qty)}
          {row('Tempo de produção', measuredTime(planned), measuredTime(time), elapsed)}
          {planned?.steps.map(step => row(step.name, step.activeMs,
            time?.steps.find(actual => actual.operationId === step.operationId)?.activeMs, elapsed, step.operationId))}
          {[...usage].map(([key, entry]) => row(entry.label, entry.expected, entry.actual, n => qty(n) + ' ' + entry.unit, key))}
        </tbody>
      </table>
    </div>
    {!planned ? <p className="text-xs text-muted-foreground">Esta OP preservou apenas as quantidades da ficha. A previsão de custos, tempo e perdas não está disponível.</p>
      : <div className="text-xs text-muted-foreground">
        {!plan.items.length ? <p>Ficha sem insumos. O custo total fica pendente.</p> :
          plan.materialsCents == null && <p>Preço previsto ausente para {[...new Set(plan.items.filter(i => !i.unitCost).map(i => i.sku))].join(', ')}.</p>}
        {!planned.complete && <p>Previsão incompleta. Confira minutos e tarifas das operações na ficha.</p>}
        {plan.losses == null && <p>Perda prevista não cadastrada na abertura da OP.</p>}
      </div>}
  </section>;
}
