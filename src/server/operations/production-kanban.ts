import 'server-only';
import { z } from 'zod';
import { canAccessPage } from '@/server/access/policy';
import type { AccessContext } from '@/server/access/types';
import type { BoardActor, KanbanRepository } from '@/server/persistence/pcp-kanban-contract';
import { kanbanRepository } from '@/server/persistence/pcp-kanban';
import { GROUP_LIMIT } from '@/lib/pcp/kanban-rules';
import { requireOperation } from './common';

export const BOARD_PAGE = '/producao/quadro';

const uuid = z.string().uuid();
const target = z.union([uuid, z.literal('concluido')]);
/** Ação em grupo (chamado nº 7): de 1 a 100 OPs, sem repetir. */
const REPEATED = 'A mesma OP aparece mais de uma vez na lista.';
/** O banco trata 'A' e 'a' como a mesma OP: a repetida é procurada sem diferenciar maiúsculas. */
const distinct = (ids: string[]) => new Set(ids.map(id => id.toLowerCase())).size === ids.length;
const orderIds = z.array(uuid).min(1).max(GROUP_LIMIT).refine(distinct, REPEATED);
const finishItems = z.array(z.object({ orderId: uuid, stepId: uuid }).strict()).min(1).max(GROUP_LIMIT)
  .refine(v => distinct(v.map(i => i.orderId)), REPEATED);
const finishSchema = z.object({
  lossQuantity: z.number().finite().min(0).max(1_000_000).default(0),
  lossReasonId: uuid.nullable().default(null),
  notes: z.string().trim().max(2000).nullable().transform(v => v || null).default(null),
}).strict();

const boardActor = (ctx: AccessContext): BoardActor => ({
  userId: ctx.actor.userId, source: ctx.actor.source, clientId: ctx.actor.clientId ?? null, idempotencyKey: null,
  isAdmin: ctx.actor.role === 'Administrador',
  showReceipts: ctx.actor.source === 'web' && ctx.capabilities.includes('estoque:read') && ['Administrador', 'Operador'].includes(ctx.actor.role) &&
    canAccessPage({ role: ctx.actor.role, active: ctx.active, mustChangePassword: ctx.mustChangePassword }, ctx, '/estoque'),
});

/**
 * Kanban de OPs. Ler e agir exigem acesso à produção; quem pode mover, iniciar ou finalizar cada card
 * é decidido pelas regras do quadro, a partir do funcionário vinculado ao usuário da sessão.
 */
export function createKanbanOperations(repository: KanbanRepository) {
  /** Depois da gravação, o quadro já atualizado: a tela não espera outra leitura nem mostra o botão antigo (chamado nº 6).
   *  Quem grava recebe o quadro de volta, então a permissão de leitura é conferida antes de gravar. */
  const freshBoard = async (ctx: AccessContext, write: () => Promise<unknown>) => {
    requireOperation(ctx, 'producao:read', BOARD_PAGE);
    await write();
    return repository.board(boardActor(ctx));
  };
  return {
    async board(ctx: AccessContext) {
      requireOperation(ctx, 'producao:read', BOARD_PAGE);
      return repository.board(boardActor(ctx));
    },
    async move(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, target, badge: z.string().trim().max(50).nullable().default(null) }).strict().parse(input);
      return freshBoard(ctx, () => repository.move(data.orderId, data.target, boardActor(ctx), data.badge));
    },
    async moveMany(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderIds, target, badge: z.string().trim().max(50).nullable().default(null) }).strict().parse(input);
      return freshBoard(ctx, () => repository.moveMany(data.orderIds, data.target, boardActor(ctx), data.badge));
    },
    async start(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, stepId: uuid, workerId: uuid }).strict().parse(input);
      return freshBoard(ctx, () => repository.start(data.orderId, data.stepId, data.workerId, boardActor(ctx)));
    },
    async finish(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, stepId: uuid, finish: finishSchema }).strict().parse(input);
      return freshBoard(ctx, () => repository.finish(data.orderId, data.stepId, data.finish, boardActor(ctx)));
    },
    async finishMany(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ items: finishItems }).strict().parse(input);
      return freshBoard(ctx, () => repository.finishMany(data.items, boardActor(ctx)));
    },
    async pause(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, stepId: uuid, pause: z.boolean() }).strict().parse(input);
      return freshBoard(ctx, () => data.pause ? repository.pause(data.orderId, data.stepId, boardActor(ctx)) : repository.resume(data.orderId, data.stepId, boardActor(ctx)));
    },
    async close(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, reason: z.string().trim().min(3).max(300) }).strict().parse(input);
      return freshBoard(ctx, () => repository.close(data.orderId, boardActor(ctx), data.reason));
    },
    async priority(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, urgent: z.boolean() }).strict().parse(input);
      return freshBoard(ctx, () => repository.setPriority(data.orderId, data.urgent, boardActor(ctx)));
    },
  };
}

export const productionKanban = createKanbanOperations(kanbanRepository);
