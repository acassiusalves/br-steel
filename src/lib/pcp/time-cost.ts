import { businessMilliseconds, type WorkPeriod } from './business-time';

export type HourlyRates = { labor: number; energy: number; overhead: number };
export type TimedStep = {
  operationId?: string;
  name: string; rates: HourlyRates | null; activeMs: number | null; pausedMs: number; calendar: boolean;
};
export type TimeCost = {
  steps: TimedStep[]; activeMs: number; laborCents: number; energyCents: number; overheadCents: number;
  complete: boolean;
};

export function productiveTime(start: Date | null, end: Date, pauses: { start: string; end: string }[],
  periods: WorkPeriod[], holidays: Set<string>): Pick<TimedStep, 'activeMs' | 'pausedMs' | 'calendar'> {
  const calendar = periods.length > 0;
  if (!start || end <= start) return { calendar, activeMs: null, pausedMs: 0 };
  const duration = (a: Date, b: Date) => calendar ? businessMilliseconds(a, b, periods, holidays)
    : Math.max(0, b.getTime() - a.getTime());
  let pausedMs = 0;
  for (const pause of pauses) {
    const from = new Date(Math.max(start.getTime(), Date.parse(pause.start)));
    const to = new Date(Math.min(end.getTime(), Date.parse(pause.end)));
    pausedMs += duration(from, to);
  }
  return { calendar, activeMs: Math.max(0, duration(start, end) - pausedMs), pausedMs };
}

// Tarifas em reais com 4 casas. Soma todas as OS antes de arredondar cada rubrica para centavos.
export function timeCost(steps: TimedStep[]): TimeCost {
  const total = (key: keyof HourlyRates) => {
    const weighted = steps.reduce((sum, step) => step.rates && step.activeMs != null
      ? sum + BigInt(Math.round(step.rates[key] * 10000)) * BigInt(step.activeMs) : sum, BigInt(0));
    const divisor = BigInt(3600000 * 100);
    return Number((weighted + divisor / BigInt(2)) / divisor);
  };
  return {
    steps, activeMs: steps.reduce((n, s) => n + (s.activeMs ?? 0), 0),
    laborCents: total('labor'), energyCents: total('energy'), overheadCents: total('overhead'),
    complete: steps.length > 0 && steps.every(s => s.rates != null && s.activeMs != null),
  };
}
