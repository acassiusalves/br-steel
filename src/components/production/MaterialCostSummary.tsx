import { CostComparison } from './CostComparison';
import type { MaterialCost } from '@/lib/pcp/material-cost';

const number = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 8 });
const currency = (v: number, digits = 2) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: digits });

function duration(ms: number) {
  const seconds = (ms % 60000) / 1000;
  return [ms >= 3600000 && number(Math.floor(ms / 3600000)) + ' h', ms >= 60000 && Math.floor(ms / 60000) % 60 + ' min',
    number(seconds) + ' s'].filter(Boolean).join(' ');
}

export function MaterialCostSummary({ cost, lotCents, preview = false }: {
  cost: MaterialCost; lotCents?: number; preview?: boolean;
}) {
  const { items, good, losses, totalCents, time, materialsCents } = cost;
  const total = totalCents == null ? undefined : totalCents / 100;
  const missing = items.some(item => item.unitCost == null);
  if (preview && !items.length && !time) return <CostComparison cost={cost} preview />;
  return (
    <div className="min-w-0 space-y-3">
    <CostComparison cost={cost} preview={preview} />
    <section className="rounded-md border bg-card p-3 text-sm tabular-nums">
      <h4 className="font-semibold">{time ? (preview ? 'Custo parcial da OP' : 'Custo de produção da OP') : preview ? 'Custo parcial dos insumos' : 'Custo dos insumos da OP'}</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        {number(good + losses)} previstas · Perdas de {number(losses)} · {number(good)} {preview ? 'em produção' : 'aproveitadas'}
      </p>
      {items.map((item, index) => (
        <div key={index} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <div className="min-w-0 break-words">
            <p>{item.name} · {item.sku}</p>
            <p className="text-xs text-muted-foreground">{number(item.quantity)} {item.unit}
              {item.unitCost != null && <> × {currency(item.unitCost, 8)} ·
                {item.source === 'local' ? ' Local' : item.source === 'bling' ? ' Bling' : ' Informado na OP'}</>}
            </p>
          </div>
          {item.unitCost == null ? <span className="text-amber-700">Sem custo</span> :
            <span>{currency(item.quantity * item.unitCost, 6)}</span>}
        </div>
      ))}
      {time && <div className="mt-3 space-y-2 border-t pt-2">
        <p>Insumos · <strong>{materialsCents == null ? 'Pendente' : currency(materialsCents / 100)}</strong></p>
        <p className="font-medium">Tempo de produção · {duration(time.activeMs)}</p>
        {preview && <p className="text-xs text-muted-foreground">Somente operações concluídas entram no cálculo.</p>}
        {time.steps.map((step, index) => <div key={index} className="rounded-md bg-muted/50 p-2 text-xs">
          <p className="font-medium">{step.name} · {step.activeMs == null ? 'Tempo indisponível' : duration(step.activeMs)}</p>
          <p className="text-muted-foreground">{step.calendar ? 'Dentro do expediente' : 'Tempo apontado'} · Pausas descontadas de {duration(step.pausedMs)}</p>
          {step.rates ? <p>Mão de obra {currency(step.rates.labor, 4)}/h · Energia {currency(step.rates.energy, 4)}/h · Despesas indiretas {currency(step.rates.overhead, 4)}/h</p>
            : <p className="text-amber-700">OS iniciada sem tarifas. Configure as próximas em Engenharia → Operações.</p>}
        </div>)}
        {time.complete && <dl className="space-y-1">
          <div className="flex justify-between"><dt>Mão de obra</dt><dd>{currency(time.laborCents / 100)}</dd></div>
          <div className="flex justify-between"><dt>Energia</dt><dd>{currency(time.energyCents / 100)}</dd></div>
          <div className="flex justify-between"><dt>Despesas indiretas</dt><dd>{currency(time.overheadCents / 100)}</dd></div>
        </dl>}
      </div>}
      <div className="mt-3 border-t pt-2">
        {!items.length ? <p>Sem consumo registrado. Custo indisponível.</p> :
          total == null ? <p className="text-amber-700">{missing ? 'Custo pendente. Há baixas sem preço.' : time && !time.complete
            ? 'Custo pendente. Falta tempo ou tarifa de produção.' : 'Confira os valores e as quantidades das baixas.'}</p> :
          <>
            <p>{time ? 'Total da OP' : 'Total consumido na OP'} · <strong>{currency(total)}</strong></p>
            {good > 0 ? <p>Por unidade · {currency(total)} ÷ {number(good)} = <strong>{currency(total / good, 6)}</strong></p> :
              <p>Perda total. Sem unidades para rateio.</p>}
            {lotCents != null && <p>Custo deste lote · <strong>{currency(lotCents / 100)}</strong></p>}
          </>}
      </div>
    </section>
    </div>
  );
}
