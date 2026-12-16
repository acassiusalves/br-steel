import 'server-only';
import { z } from 'zod';
import type { AccessContext } from '@/server/access/types';
import type { SuppliesReadRepository } from '@/server/persistence/supplies-contract';
import { suppliesReadRepository } from '@/server/persistence/supplies';
import type { SuppliesWriteRepository } from '@/server/persistence/supplies-write-contract';
import { validateLimits } from '@/server/persistence/supplies-write-contract';
import { suppliesWriteRepository } from '@/server/persistence/supplies-write';
import type { WriteActor } from '@/server/persistence/write-audit';
import { dateSchema, documentIdSchema, pageInputSchema, requireOperation, OperationError } from './common';
import { withSupplyGuard } from '@/server/persistence/material-release';
import { requireCoreWritesEnabled } from './maintenance';

const finite = z.number().finite().min(0).max(1e12);
// No catálogo, medidas como 1/2 fazem parte do SKU. Os documentos usam ID próprio ou hash do código.
export const supplySkuSchema = z.string().trim().min(1).max(200).refine(v => v !== '.' && v !== '..' && !v.includes('\0'));
const fields = z.object({ nome: z.string().trim().min(1).max(200), codigo: supplySkuSchema, gtin: z.string().max(50).default(''), unidade: z.string().trim().min(1).max(20),
  precoCusto: finite, estoqueMinimo: finite, estoqueMaximo: finite, tempoEntrega: finite });
const movementSchema = z.object({ supplyId: documentIdSchema, type: z.enum(['entrada', 'saida']), quantity: z.number().finite().positive().max(1e12), unitCost: finite.optional(), notes: z.string().trim().max(2000).optional() });
const limitsSchema = z.object({ sku: supplySkuSchema, estoqueMinimo: finite.optional(), estoqueMaximo: finite.optional() }).strict().refine(v => v.estoqueMinimo !== undefined || v.estoqueMaximo !== undefined);
const notFound = () => new OperationError('NOT_FOUND', 'Insumo não encontrado.', 404);

const writeActor = (context: AccessContext): WriteActor => ({
  userId: context.actor.userId, source: context.actor.source,
  clientId: context.actor.clientId ?? null, idempotencyKey: null,
});

/** Authorization remains at the operation boundary for every persistence adapter. */
export function createSuppliesReadOperations(repository: SuppliesReadRepository) {
  return {
    async listSupplies(context: AccessContext, raw: unknown) {
      requireOperation(context, 'insumos:read');
      return repository.list(pageInputSchema.strict().parse(raw));
    },
    async listMovements(context: AccessContext, raw: unknown) {
      requireOperation(context, 'insumos:read');
      const input = pageInputSchema.extend({ supplyId: documentIdSchema, from: dateSchema.optional(), to: dateSchema.optional() }).strict().parse(raw);
      if (input.from && input.to && input.from > input.to) throw new OperationError('INVALID_INPUT', 'Período inválido.');
      return repository.listMovements(input);
    },
  };
}
export const { listSupplies, listMovements } = createSuppliesReadOperations(suppliesReadRepository);

export function createSuppliesWriteOperations(repository: SuppliesWriteRepository) {
  /** Authorize first, then refuse during maintenance, then validate. */
  const guard = async (context: AccessContext) => {
    requireOperation(context, 'insumos:write');
    await requireCoreWritesEnabled();
  };
  async function updateSupplyRecord(context: AccessContext, id: string, raw: unknown) {
    await guard(context);
    documentIdSchema.parse(id);
    const input = fields.partial().strict().parse(raw);
    const save = () => repository.update(id, input, writeActor(context));
    return repository === suppliesWriteRepository && (input.codigo || input.unidade)
      ? withSupplyGuard({ id, sku: input.codigo }, save) : save();
  }
  return {
    updateSupplyRecord,
    async createSupply(context: AccessContext, raw: unknown) {
      await guard(context);
      const input = fields.parse(raw);
      validateLimits(input);
      const save = () => repository.create(input, writeActor(context));
      return repository === suppliesWriteRepository ? withSupplyGuard({ sku: input.codigo }, save) : save();
    },
    /** Duplicate SKUs are an operation-level rule: persistence only resolves the identifier. */
    async updateSupplyLimits(context: AccessContext, raw: unknown) {
      await guard(context);
      const input = limitsSchema.parse(raw);
      const matches = await repository.findBySku(input.sku);
      if (!matches.length) throw notFound();
      if (matches.length > 1) throw new OperationError('DUPLICATE_SKU', 'Há cadastros duplicados para este SKU. Corrija antes de atualizar.', 409);
      const data = { ...(input.estoqueMinimo !== undefined ? { estoqueMinimo: input.estoqueMinimo } : {}), ...(input.estoqueMaximo !== undefined ? { estoqueMaximo: input.estoqueMaximo } : {}) };
      return updateSupplyRecord(context, matches[0], data);
    },
    async deleteSupplyRecord(context: AccessContext, id: string) {
      await guard(context);
      documentIdSchema.parse(id);
      const remove = () => repository.remove(id, writeActor(context));
      return repository === suppliesWriteRepository ? withSupplyGuard({ id }, remove) : remove();
    },
    async recordMovement(context: AccessContext, raw: unknown) {
      await guard(context);
      const input = movementSchema.parse(raw);
      const save = () => repository.recordMovement(input, writeActor(context));
      return repository === suppliesWriteRepository && input.type === 'saida'
        ? withSupplyGuard({ id: input.supplyId, withdrawal: input.quantity }, save) : save();
    },
  };
}
export const { createSupply, updateSupplyRecord, updateSupplyLimits, deleteSupplyRecord, recordMovement } =
  createSuppliesWriteOperations(suppliesWriteRepository);
