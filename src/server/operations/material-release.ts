import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { materialCost } from '@/lib/pcp/material-cost';
import { totalRequirements } from '@/lib/pcp/material-needs';
import { commitments, precision, type Allocation, type MaterialState } from '@/lib/pcp/material-release';
import type { AccessContext } from '@/server/access/types';
import { orderMaterials } from '@/server/persistence/postgres-material-needs';
import { allocations, conflict, logMaterial } from '@/server/persistence/material-release';
import { suppliesWriteRepository } from '@/server/persistence/supplies-write';
import type { WriteActor } from '@/server/persistence/write-audit';
import { OperationError, requireOperation, requireWebPage, result } from './common';
import { materialStock, stockIssue } from './material-needs';
import { requireCoreWritesEnabled } from './maintenance';

const command = z.object({
  id: z.string().uuid(), revision: z.string().uuid().nullable(),
  action: z.enum(['release', 'consume', 'price', 'settle', 'undo', 'reconcile', 'retry']),
  sku: z.string().trim().min(1).max(200).optional(),
  quantity: z.number().finite().positive().max(1e12).refine(n => precision(n) === n).optional(),
  unitCost: z.number().finite().positive().max(1e12).refine(n => precision(n) === n).optional(),
  note: z.string().trim().max(300).optional(),
}).strict();

export async function stockCommitments(ctx: AccessContext) {
  requireOperation(ctx, 'insumos:read');
  requireWebPage(ctx, '/insumos');
  return result([...commitments(await allocations.active()).values()], 'postgres');
}

function available(stock: Awaited<ReturnType<typeof materialStock>>, line: Allocation) {
  const item = stock.bySku.get(line.sku);
  if (!item || item.estoqueAtual == null || stockIssue(item, line.ref, line.unit) || item.source !== line.source ||
      item.local?.id !== line.supplyId || (item.lotDeposit ?? item.local?.stockControl?.deposit ?? null) !== line.deposit)
    conflict('Confira o saldo, a unidade e o vínculo de ' + line.sku + '.');
  if (line.source === 'local' && !item.remote?.semi && (!item.local?.id || item.local.unidade?.trim() !== line.unit))
    conflict('Revise a unidade do cadastro local de ' + line.sku + '.');
  const held = stock.holds.get(line.sku);
  return precision(item.estoqueAtual - (held?.reserved ?? 0) - (held?.pendingMirror ?? 0) + line.reserved);
}

function applyConsumption(state: MaterialState, line: Allocation, quantity: number, user: string, unitCost?: number, note?: string, movement?: string) {
  line.consumed = precision(line.consumed + quantity);
  line.reserved = Math.max(0, precision(line.reserved - quantity));
  if (line.source === 'bling') line.pendingMirror = precision(line.pendingMirror + quantity);
  delete state.pending;
  logMaterial(state, { action: 'consume', user, sku: line.sku, quantity, unitCost, note, movement });
}

export async function changeMaterials(ctx: AccessContext, raw: unknown) {
  requireOperation(ctx, 'producao:write', '/producao/ops');
  requireOperation(ctx, 'insumos:write', '/insumos');
  requireWebPage(ctx, '/insumos');
  await requireCoreWritesEnabled();
  const { id, revision, action, sku, quantity, note, unitCost: informed } = command.parse(raw);
  if (action === 'price' && ctx.actor.role !== 'Administrador')
    throw new OperationError('FORBIDDEN', 'Somente o administrador pode informar custos.', 403);
  const user = ctx.actor.userId;
  const actor: WriteActor = { userId: user, source: ctx.actor.source, clientId: null, idempotencyKey: null };
  if (action === 'reconcile' && ctx.actor.role !== 'Administrador')
    throw new OperationError('FORBIDDEN', 'Somente o administrador pode confirmar o espelho.', 403);
  return allocations.exclusive(async () => {
    const orders = await orderMaterials.read({ scope: 'order', id });
    const order = orders.find(o => o.id === id);
    if (!order?.number || order.legacy || !order.recipe?.materials.length) conflict('OP sem receita de insumos preservada.');
    if ((order.state?.revision ?? null) !== revision) conflict('OP atualizada. Confira os valores antes de continuar.');
    const stock = action === 'release' || action === 'consume' ? await materialStock(ctx, action === 'consume') : null;
    const state = await allocations.change(id, revision, actor, (current, status) => {
      if (action === 'retry') {
        if (!current?.pending) conflict('Não há baixa pendente.');
        return current;
      }
      if (current?.pending) conflict('Conclua primeiro a baixa pendente.');
      if (action === 'reconcile') {
        const line = current?.lines.find(l => l.sku === sku);
        if (!current || !line?.pendingMirror || !note) conflict('Confira o espelho e informe a referência da baixa.');
        logMaterialReconciliation(current, line, user, note);
        return current;
      }
      if (status !== 'a_produzir' && status !== 'produzindo') conflict('OP fora de produção.');
      if (action === 'price') {
        if (!current || !sku || !informed || !note || !['released', 'settled'].includes(current.phase))
          conflict('Informe o custo unitário e a origem do preço.');
        const missing = materialCost(current, 0, 0).items.some(i => i.sku === sku && !i.unitCost);
        if (!missing) conflict('Não há consumo sem custo para este insumo.');
        logMaterial(current, { action: 'price', user, sku, unitCost: informed, note });
        return current;
      }
      if (action === 'release' && stock) {
        if (current && current.phase !== 'returned') conflict('Esta OP já foi liberada.');
        const { totals, incomplete } = totalRequirements([order]);
        if (incomplete.length || !totals.length) conflict('Revise os insumos da ficha.');
        const lines = totals.map(({ row, ref }): Allocation => {
          const item = stock.bySku.get(row.sku);
          const planned = precision(row.needed);
          if (row.issue || !item || planned <= 0) conflict('Confira o vínculo e o consumo de ' + row.sku + '.');
          const line: Allocation = { ref, sku: row.sku, name: row.name, unit: row.unit, planned, source: item.source,
            supplyId: item.local?.id, deposit: item.lotDeposit ?? item.local?.stockControl?.deposit ?? null, reserved: 0, consumed: 0, pendingMirror: 0 };
          if (item.lotDeposit != null && !Number.isSafeInteger(planned))
            conflict('A reserva de semiacabados com lotes exige peças inteiras.');
          const free = available(stock, line);
          if (free < planned) conflict('Saldo livre insuficiente para ' + row.sku + '. Faltam ' +
            precision(planned - Math.max(0, free)).toLocaleString('pt-BR', { maximumFractionDigits: 8 }) + ' ' + row.unit + '.');
          line.reserved = planned;
          return line;
        });
        const next: MaterialState = { phase: 'released', lines, events: current?.events ?? [], revision: '', committed: true };
        logMaterial(next, { action, user });
        return next;
      }
      if (current?.phase !== 'released') conflict('Esta OP não tem reserva ativa.');
      if (action === 'undo' || action === 'settle') {
        if (action === 'undo' && (status !== 'a_produzir' || current.lines.some(l => l.consumed)))
          conflict('A produção ou o consumo já começou.');
        if (action === 'settle' && current.lines.some(l => !l.consumed) && !note)
          conflict('Justifique os insumos sem consumo antes de finalizar.');
        current.phase = action === 'undo' ? 'returned' : 'settled';
        current.lines.forEach(l => { l.reserved = 0; });
        logMaterial(current, { action, user, note });
        return current;
      }
      const line = current.lines.find(l => l.sku === sku);
      if (!line || !stock || !quantity || action !== 'consume') conflict('Revise o material e a quantidade consumida.');
      if (quantity > available(stock, line)) conflict('O consumo supera o saldo disponível para esta OP.');
      if (quantity > line.reserved && !note) conflict('Justifique o consumo acima do previsto.');
      const item = stock.bySku.get(line.sku)!;
      const price = line.source === 'local' ? item.local?.precoCusto : item.remote?.cost;
      const unitCost = price && price > 0 && price <= 1e12 && precision(price) > 0 ? precision(price) : undefined;
      if (line.source === 'local' && !item.remote?.semi) {
        // A intenção é durável antes da saída. Uma repetição usa o mesmo ID no Firestore ou PostgreSQL.
        // Protege também o excedente autorizado se for necessário retomar a baixa.
        line.reserved = Math.max(line.reserved, quantity);
        current.pending = { id: randomUUID(), user, sku: line.sku, quantity, unitCost, note };
        current.revision = randomUUID();
        current.committed = true;
      } else applyConsumption(current, line, quantity, user, unitCost, note);
      return current;
    });
    const pending = state.pending;
    if (pending) {
      const line = state.lines.find(l => l.sku === pending.sku)!;
      if (!line.supplyId) conflict('Insumo local sem cadastro.');
      await suppliesWriteRepository.recordMovement({
        type: 'saida', supplyId: line.supplyId, quantity: pending.quantity,
        notes: 'Consumo da OP ' + order.number + (pending.note ? ' · ' + pending.note : ''),
        production: { id: pending.id, orderId: id, orderNumber: order.number, sku: line.sku, unit: line.unit },
      }, { ...actor, userId: pending.user });
      await allocations.change(id, state.revision, actor, current => {
        if (!current || current.pending?.id !== pending.id) conflict('Atualize a OP para verificar a baixa.');
        applyConsumption(current, current.lines.find(l => l.sku === pending.sku)!, pending.quantity, pending.user, pending.unitCost, pending.note, pending.id);
        return current;
      });
    }
    return result({ id }, 'postgres');
  });
}

function logMaterialReconciliation(state: MaterialState, line: Allocation, user: string, note: string) {
  const quantity = line.pendingMirror;
  line.pendingMirror = 0;
  logMaterial(state, { action: 'reconcile', sku: line.sku, quantity, user, note });
}
