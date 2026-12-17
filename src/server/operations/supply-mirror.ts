import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { classifications } from '@/lib/finished/classification';
import type { SupplyCandidates, SupplyControl, SupplyMirror } from '@/types/supply';
import type { AccessContext } from '@/server/access/types';
import { finished } from '@/server/persistence/finished';
import { suppliesWriteRepository } from '@/server/persistence/supplies-write';
import { account, readBlingBalances } from '@/server/integrations/finished-bling';
import { supplySkuSchema } from './supplies';
import { readFinishedCatalog } from './stock';
import { withSupplyGuard } from '@/server/persistence/material-release';
import { requireCoreWritesEnabled } from './maintenance';
import { OperationError, documentIdSchema, requireWebPage, requireOperation, result } from './common';

function authorize(ctx: AccessContext) {
  requireWebPage(ctx, '/insumos');
  requireOperation(ctx, 'insumos:read');
}

// A busca de inclusão não precisa dos saldos de acabados, vendas ou ordens do PCP.
export async function supplyCandidates(ctx: AccessContext) {
  authorize(ctx);
  requireWebPage(ctx, '/produtos');
  requireWebPage(ctx, '/estoque');
  requireOperation(ctx, 'estoque:read');
  requireOperation(ctx, 'insumos:write');
  if (ctx.actor.role !== 'Administrador') throw new OperationError('FORBIDDEN', 'Acesso restrito ao administrador.', 403);
  const [state, snapshot] = await Promise.all([finished.load(false), readFinishedCatalog(true)]);
  if (!snapshot.catalog.length) throw new OperationError('UNAVAILABLE', 'Catálogo indisponível. Tente novamente.', 503);
  const tags = classifications(state.events, account());
  const registered = new Set(state.products.map(p => p.sku));
  const registeredIds = new Set(state.products.map(p => p.blingId));
  const catalog = snapshot.catalog.filter(r => r.active && !registered.has(r.sku) && !registeredIds.has(r.id) && r.sku.length <= 150 && tags.get(r) === 'unknown' &&
    !r.unkeyed && !r.ambiguous && !r.conflict && supplySkuSchema.safeParse(r.sku).success)
    .map(({ id, sku, name, format }) => ({ id, sku, name, parent: format === 'V' }));
  return result<SupplyCandidates>({ version: state.version, catalog }, 'mixed', snapshot.warnings);
}

// Nunca devolver o catálogo comercial inteiro a quem só pode consultar insumos.
export function supplyMirror(ctx: AccessContext) {
  return readMirror(ctx, ctx.actor.role === 'Administrador');
}

// Uso exclusivo na baixa. Os custos são gravados na OP mesmo quando o operador não pode vê-los.
export function productionMirror(ctx: AccessContext, costing: boolean) {
  if (!costing) return readMirror(ctx, ctx.actor.role === 'Administrador', true);
  requireOperation(ctx, 'insumos:write', '/insumos');
  requireOperation(ctx, 'producao:write', '/producao/ops');
  return readMirror(ctx, true, true);
}

async function readMirror(ctx: AccessContext, includeCost: boolean, production = false) {
  authorize(ctx);
  const owner = account();
  const index = classifications(await finished.classificationEvents(), owner);
  const items = [...index.supplyItems, ...(production ? index.semiItems.map(item => ({ ...item, tags: [] })) : [])];
  if (!items.length) return result<SupplyMirror[]>([], 'postgres');
  const snapshot = await readFinishedCatalog(includeCost);
  const warnings = [...snapshot.warnings];
  const catalog = new Map(snapshot.catalog.map((row) => [row.id, row]));
  const rows = items.map(({ id, sku, tags }): SupplyMirror => {
    const row = catalog.get(id);
    const semi = index.semiBySku.get(sku) === id;
    if (!row || row.sku !== sku || row.conflict || row.unkeyed || row.ambiguous || (semi && row.format !== 'S'))
      return { id, sku, tags, account: owner, name: sku, physical: null, virtual: null, locations: [], unavailable: true };
    return {
      id, sku, tags, semi, account: owner, name: row.name, unit: row.unit || (semi ? 'UN' : undefined), inactive: !row.active, parent: row.format === 'V', physical: row.physical, virtual: row.virtual,
      min: row.min, max: row.max, cost: includeCost ? row.cost : undefined,
      asOf: row.asOf, physicalAsOf: row.physicalAsOf, locations: row.locations ?? [],
    };
  });
  const pending = rows.filter((r) => !r.parent && !r.unavailable && !r.locations.length);
  if (pending.length && !process.env.FIRESTORE_EMULATOR_HOST) {
    const balances = await readBlingBalances(pending.map((r) => r.id), 'supplies').catch(() => null);
    if (!balances || balances.size !== pending.length)
      warnings.push('Leitura por depósito incompleta. Confira as datas dos saldos disponíveis.');
    for (const row of pending) {
      const balance = balances?.get(row.id);
      if (!balance) continue;
      row.locations = balance.locations;
      if (balance.physical != null) {
        row.physical = balance.physical;
        row.physicalAsOf = balance.asOf;
      }
      if (balance.virtual != null) {
        row.virtual = balance.virtual;
        row.asOf = balance.asOf;
      }
    }
  }
  return result(rows, 'mixed', warnings);
}

const controlInput = z.object({
  supplyId: documentIdSchema.optional(),
  sku: supplySkuSchema,
  blingId: z.number().int().positive().safe(),
  account: z.string().min(1).max(200),
  source: z.enum(['bling', 'local']),
  deposit: z.number().int().positive().safe().nullable(),
  revision: z.string().uuid().nullable(),
  local: z.number().finite().nullable(),
  unit: z.string().trim().min(1).max(20).optional(),
}).strict();

export async function setSupplyControl(ctx: AccessContext, raw: unknown) {
  authorize(ctx);
  requireOperation(ctx, 'insumos:write');
  if (ctx.actor.role !== 'Administrador') throw new OperationError('FORBIDDEN', 'Somente o administrador pode trocar o controle.', 403);
  await requireCoreWritesEnabled();
  const input = controlInput.parse(raw);
  const { supplyId, source, sku, deposit, blingId, local, revision } = input;
  const actor = { userId: ctx.actor.userId, source: ctx.actor.source, clientId: null, idempotencyKey: null };
  const owner = account();
  const next: SupplyControl = { source, account: source === 'local' && supplyId ? input.account : owner, blingId, deposit: source === 'bling' ? deposit : null, revision: randomUUID() };
  let item: SupplyMirror | undefined;
  if (source === 'bling' || !supplyId) {
    item = (await supplyMirror(ctx)).data.find((row) => row.id === blingId && row.sku === sku);
    if (input.account !== owner || !item || item.parent || item.unavailable ||
        (deposit !== null && item.locations.filter((d) => d.id === deposit).length !== 1))
      throw new OperationError('CONFLICT', 'Revise a conta, o SKU, a classificação e o depósito do insumo.', 409);
  }
  if (source === 'bling' && (deposit === null ? item?.physical : item?.locations.find(d => d.id === deposit)?.physical) == null)
    throw new OperationError('CONFLICT', 'O saldo físico está indisponível. Atualize o espelho.', 409);
  const matches = await suppliesWriteRepository.findBySku(sku);
  if (supplyId) {
    if (matches.length !== 1 || matches[0] !== supplyId)
      throw new OperationError('STALE', 'SKU local divergente ou duplicado. Revise o cadastro.', 409);
    return withSupplyGuard({ sku, id: supplyId }, () =>
      suppliesWriteRepository.update(supplyId, {}, actor, { next, sku, local, revision }));
  }
  if (matches.length || !item || !input.unit || revision || local !== null)
    throw new OperationError('STALE', 'Confira a unidade e se o insumo já possui cadastro local.', 409);
  // Uma nova ficha começa com saldo local zero. Nunca copiar as unidades do ERP.
  const unit = input.unit;
  return withSupplyGuard({ sku }, () => suppliesWriteRepository.create({
    nome: item.name, codigo: sku, unidade: unit, stockControl: next,
    ...(item.min != null ? { estoqueMinimo: item.min } : {}),
    ...(item.max != null ? { estoqueMaximo: item.max } : {}),
  }, actor));
}
