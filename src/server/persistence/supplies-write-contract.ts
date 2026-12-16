import type { OperationResult } from '@/types/operations';
import { OperationError } from '@/server/operations/common';
import type { SupplyControl } from '@/types/supply';
import type { WriteActor } from './write-audit';

export type SupplyFields = {
  nome: string; codigo: string; gtin: string; unidade: string;
  precoCusto: number; estoqueMinimo: number; estoqueMaximo: number; tempoEntrega: number;
};
export type LinkedSupply = Pick<SupplyFields, 'nome' | 'codigo' | 'unidade'> &
  Partial<SupplyFields> & { stockControl: SupplyControl };
export type SourceChange = { next: SupplyControl; sku: string; revision: string | null; local: number | null };

export function requireLocalBalance(row: Record<string, unknown>) {
  if ((row.stockControl as SupplyControl | undefined)?.source === 'bling')
    throw new OperationError('MIRRORED', 'Saldo controlado pelo Bling. Selecione o controle local antes de movimentar.', 409);
}

export function sourcePatch(row: Record<string, unknown>, input: Partial<SupplyFields>, change?: SourceChange) {
  const control = row.stockControl as SupplyControl | undefined;
  if (!change) {
    if (input.codigo && input.codigo !== row.codigo && control)
      throw new OperationError('LINKED', 'O SKU está vinculado ao Bling. Mantenha o código original.', 409);
    return {};
  }
  if ((control && (control.blingId !== change.next.blingId || control.account !== change.next.account)) ||
      row.codigo !== change.sku || (control?.revision ?? null) !== change.revision ||
      (row.estoqueAtual ?? null) !== change.local)
    throw new OperationError('STALE', 'O saldo ou o vínculo mudou. Atualize os insumos e confira novamente.', 409);
  if (change.next.source === 'local' && control?.source !== 'bling')
    throw new OperationError('STALE', 'Este insumo já usa o saldo local.', 409);
  return { stockControl: change.next };
}
/** Referência interna, nunca aceita pela rota de movimentação manual. */
export type MaterialDebit = { id: string; sku: string; unit: string; orderId: string; orderNumber: number };
export function validateDebit(doc: Record<string, unknown>, input: MovementInput) {
  if (!input.production) return;
  const { sku, unit } = input.production;
  if (input.type !== 'saida' || doc.codigo !== sku || String(doc.unidade ?? '').trim() !== unit ||
      typeof doc.estoqueAtual !== 'number' || doc.estoqueAtual + 1e-9 < input.quantity)
    throw new OperationError('STALE', 'Revise o saldo, o SKU e a unidade antes de dar baixa.', 409);
}
export type MovementInput = {
  production?: MaterialDebit;
  supplyId: string; type: 'entrada' | 'saida'; quantity: number; unitCost?: number; notes?: string;
};

/**
 * Compares whatever pair is present, so a partial update is checked against the values already stored.
 * Non-numeric legacy values are ignored here exactly as before; they fail later, where balance is read.
 */
export function validateLimits(data: { estoqueMinimo?: unknown; estoqueMaximo?: unknown }) {
  if (typeof data.estoqueMinimo === 'number' && typeof data.estoqueMaximo === 'number'
    && data.estoqueMinimo > data.estoqueMaximo) {
    throw new OperationError('INVALID_LIMITS', 'O estoque mínimo não pode ser maior que o máximo.');
  }
}

/** Server-internal persistence. Operations authorize callers and validate inputs first. */
export interface SuppliesWriteRepository {
  /** Up to two ids, so the caller can tell "missing" from "ambiguous" without a second query. */
  findBySku(sku: string): Promise<string[]>;
  create(input: SupplyFields | LinkedSupply, actor: WriteActor): Promise<OperationResult<{ id: string }>>;
  update(id: string, input: Partial<SupplyFields>, actor: WriteActor, change?: SourceChange): Promise<OperationResult<{ id: string }>>;
  remove(id: string, actor: WriteActor): Promise<OperationResult<{ id: string }>>;
  recordMovement(input: MovementInput, actor: WriteActor): Promise<OperationResult<{ id: string; newStock: number }>>;
}
