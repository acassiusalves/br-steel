import 'server-only';
import type { AccessContext } from '@/server/access/types';
import type { SheetCatalog, SheetInput, MaterialOption } from '@/server/persistence/pcp-engineering-contract';
import { finished } from '@/server/persistence/finished';
import { suppliesReadRepository } from '@/server/persistence/supplies';
import { account } from '@/server/integrations/finished-bling';
import { classifications } from '@/lib/finished/classification';
import type { SupplyRead } from '@/types/supply';
import { OperationError, requireOperation, requireWebPage, result } from './common';
import { readFinishedCatalog } from './stock';

export async function localSupplies() {
  const rows: SupplyRead[] = [];
  let cursor: string | undefined;
  do {
    const page = await suppliesReadRepository.list({ limit: 100, cursor });
    rows.push(...page.data);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return rows;
}

// Editor exclusivo do administrador. O custo sugerido respeita a origem do saldo do insumo.
export async function sheetCatalog(ctx: AccessContext) {
  requireWebPage(ctx, '/producao/engenharia');
  requireOperation(ctx, 'producao:write', '/producao/engenharia');
  if (ctx.actor.role !== 'Administrador') throw new OperationError('FORBIDDEN', 'Apenas administradores editam as fichas.', 403);
  requireOperation(ctx, 'insumos:read', '/insumos');
  requireWebPage(ctx, '/produtos');
  const [state, snapshot, local] = await Promise.all([finished.load(false), readFinishedCatalog(true), localSupplies()]);
  if (!snapshot.catalog.length && state.events.length) {
    throw new OperationError('UNAVAILABLE', 'Catálogo de produtos indisponível. Tente novamente.', 503);
  }
  const owner = account();
  const tags = classifications(state.events, owner);
  const byId = new Map(snapshot.catalog.map(p => [p.id, p]));
  const materials = new Map<string, MaterialOption>();
  const counts = new Map<string, number>();
  for (const s of local) if (s.codigo) counts.set(s.codigo, 1 + (counts.get(s.codigo) ?? 0));
  const registered = new Map(local.map(s => [s.codigo, s]));
  const products = new Map<string, string>();
  const finishedSkus = new Set(state.products.map(p => p.sku));
  const finishedIds = new Set(state.products.map(p => p.blingId));
  let excluded = 0;
  for (const link of tags.supplyItems) {
    const p = byId.get(link.id);
    const s = registered.get(link.sku);
    const control = s?.stockControl;
    if (p?.format === 'V') continue;
    if (!p?.active || p.conflict || p.ambiguous || p.unkeyed || p.sku !== link.sku || finishedIds.has(p.id) || finishedSkus.has(link.sku) ||
        (counts.get(link.sku) ?? 0) > 1 || (control && (control.account !== owner || control.blingId !== p.id))) {
      excluded++;
      continue;
    }
    materials.set(p.sku, {
      ref: JSON.stringify(['bling', owner, p.id]), sku: p.sku, name: s?.nome || p.name,
      unit: s?.unidade?.trim() || p.unit?.trim() || '', tags: link.tags,
      referenceCost: s && control?.source !== 'bling' ? s.precoCusto : p.cost,
    });
  }
  // Um semiacabado pode ser o resultado de uma ficha e material de outra.
  for (const { id, sku } of tags.semiItems) {
    const p = byId.get(id);
    const tracked = state.products.find(x => x.sku === sku);
    if (!p?.active || p.sku !== sku || p.format !== 'S' || p.ambiguous || p.unkeyed || p.conflict ||
        registered.has(sku) || (tracked && (tracked.blingId !== id || tracked.semiAccount !== owner))) {
      excluded++;
      continue;
    }
    materials.set(sku, { sku, name: p.name, unit: p.unit?.trim() || 'UN', tags: [], semi: true,
      ref: JSON.stringify(['semi', owner, id]), referenceCost: tracked?.owner === 'local' ? undefined : p.cost });
  }
  for (const s of local) {
    if (s.codigo && (tags.supplies.has(s.codigo) || tags.semiBySku.has(s.codigo))) continue;
    if (!s.codigo || s.stockControl || counts.get(s.codigo) !== 1 || finishedSkus.has(s.codigo)) {
      excluded++;
      continue;
    }
    materials.set(s.codigo, { ref: JSON.stringify(['local', s.id]), name: s.nome, sku: s.codigo,
      unit: s.unidade?.trim() || '', tags: [], referenceCost: s.precoCusto });
  }
  for (const p of snapshot.catalog) {
    if (p.active && !p.unkeyed && !p.ambiguous && !p.conflict && p.format === 'S' && p.sku.length <= 100 &&
        !tags.supplies.has(p.sku) && !registered.has(p.sku) && !finishedSkus.has(p.sku) && !finishedIds.has(p.id)) products.set(p.sku, p.name);
  }
  for (const p of state.products) {
    if (p.kind !== 'final' || tags.supplies.has(p.sku) || registered.has(p.sku) || p.sku.length > 100) continue;
    if (p.blingId) {
      const linked = byId.get(p.blingId);
      if (!linked?.active || linked.conflict || linked.ambiguous || linked.sku !== p.sku || linked.format === 'V') continue;
    }
    products.set(p.sku, p.name);
  }
  return result<SheetCatalog>({
    products: [...products].filter(([sku]) => !tags.semiBySku.has(sku) || materials.get(sku)?.semi)
      .map(([sku, name]) => ({ sku, name, semi: materials.get(sku)?.semi })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    materials: [...materials.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), excluded,
  }, 'mixed');
}

export async function validateSheetMaterials(ctx: AccessContext, sheet: SheetInput) {
  if (!sheet.materials?.length) return;
  const { data } = await sheetCatalog(ctx);
  const byRef = new Map(data.materials.map(m => [m.ref, m]));
  if (!data.products.some(p => p.sku === sheet.sku))
    throw new OperationError('INVALID_INPUT', 'Selecione um produto ou semiacabado válido para vincular materiais.');
  for (const m of sheet.materials) {
    const item = byRef.get(m.ref);
    if (!item || item.sku !== m.sku || (item.unit && item.unit !== m.unit))
      throw new OperationError('STALE', 'Confira o vínculo e a unidade de ' + m.sku + '. Reabra a ficha.', 409);
    m.name = item.name;
  }
}
