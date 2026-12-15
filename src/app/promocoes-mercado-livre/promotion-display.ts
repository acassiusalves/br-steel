import { fetchOperation } from '@/lib/operation-client';
import { mlTime, type Campaign, type Opportunity, type PromotionsInput, type PromotionsResult } from '@/lib/ml-promotions';

const moneyFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const countFormat = new Intl.NumberFormat('pt-BR');
const percentFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

export const money = (value: number | null) => value === null ? '—' : moneyFormat.format(value);
export const count = (value: number) => countFormat.format(value);
export const percent = (value: number | null) => value === null ? '—' : `${percentFormat.format(value)}%`;

export function dateTime(value: string | null) {
  if (!value) return '—';
  const date = mlTime(value);
  return Number.isFinite(date) ? dateFormat.format(date) : '—';
}

const statuses: Record<string, string> = {
  active: 'Em andamento', started: 'Em andamento', running: 'Em andamento',
  candidate: 'Candidato', pending: 'Pendente', invited: 'Convidado',
  scheduled: 'Agendado', programmed: 'Agendado', approved: 'Aprovado',
  finished: 'Encerrado', ended: 'Encerrado', inactive: 'Inativo',
  paused: 'Pausado', canceled: 'Cancelado', cancelled: 'Cancelado',
  rejected: 'Recusado', deleted: 'Removido', unknown: 'Status indisponível',
};

export const statusLabel = (status: string) => statuses[status] ?? (status || 'Status indisponível');

export const operationNames = {
  join: 'Aderir', update: 'Alterar participação', remove: 'Remover participação',
} as const;

export const campaignKey = ({ promotionId, type }: Campaign) => `${type}:${promotionId}`;
export const itemKey = ({ itemId, offerId }: Opportunity) => `${itemId}:${offerId ?? ''}`;

export function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('pt-BR');
}

export function parseAmount(value: string) {
  const trimmed = value.trim();
  return /^\d+(?:[,.]\d{1,2})?$/.test(trimmed) ? Number(trimmed.replace(',', '.')) : null;
}

/** Custos internos. A tarifa e o frete são descontados no repasse do ML. */
export function promotionCost(product: number | undefined, savedTotal: number | undefined, value: string) {
  const addExpenses = product !== undefined && savedTotal === undefined;
  const amount = parseAmount(value);
  const cents = amount === null ? null
    : Math.round(amount * 100) + (addExpenses ? Math.round(product * 100) : 0);
  const total = cents !== null && cents > 0 && cents <= 9_999_999_900 ? cents / 100 : null;
  const valid = !value.trim() || total !== null;
  return {
    label: addExpenses ? 'Outros custos internos (R$)' : 'Custo interno por unidade (R$)',
    valid, total, estimate: valid ? total ?? product ?? null : null,
    productOnly: valid && total === null && product !== undefined,
  };
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Não foi possível concluir a solicitação.';
}

export async function requestPromotion<T extends PromotionsInput['action']>(
  input: Extract<PromotionsInput, { action: T }>, signal?: AbortSignal,
): Promise<Extract<PromotionsResult, { action: T }>> {
  const { data } = await fetchOperation<PromotionsResult>('/api/operations/ml-promotions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal,
  });
  if (data?.action !== input.action) throw new Error('Resposta inesperada ao consultar promoções.');
  return data as Extract<PromotionsResult, { action: T }>;
}
