import 'server-only';
import type { MaterialState } from '@/lib/pcp/material-release';
import { finishedWriteLock, receiveCompletedOrder } from './finished';
import { finishExecution, startExecution } from './production-time-cost';
import { checkMaterials } from './material-release';
import type { Pool, PoolClient } from 'pg';
import { OperationError, result } from '@/server/operations/common';
import {
  DONE, GROUP_LIMIT, TODO, closeError, columnOf, corteMotherCompletes, currentQuantity, finishCompletesOrder, finishError, isCorteMother, moveError, nextColumn, pauseError, priorityError, queueOrder, repeatedMove, repeatedMoveError, startError, waitStepOf,
  type KanbanActor, type KanbanOrder, type KanbanStep, type KanbanTeam, type PartsCount, type StepStatus,
} from '@/lib/pcp/kanban-rules';
import type { OrderKind } from '@/lib/pcp/op-generator';
import { productiveTime } from '@/lib/pcp/time-cost';
import { businessMinutes, type WorkPeriod } from '@/lib/pcp/business-time';
import type { Board, BoardActor, BoardCard, FinishInput, KanbanRepository } from './pcp-kanban-contract';
import { normalizeBadge } from '@/server/access/badges';
import { recordWriteAudit } from './write-audit';
import { withOperationalWrite } from './postgres-write';

type Row = Record<string, unknown>;
type Queryable = Pool | PoolClient;

const refuse = (message: string | null) => { if (message) throw new OperationError('INVALID_INPUT', message); };
function fail(message: string): never { throw new OperationError('INVALID_INPUT', message); }

/** Crachá bipado → funcionário, com a mesma normalização do cadastro e do login. */
function workerByBadge(workers: Row[], badge: string | null | undefined): Row {
  if (!badge?.trim()) fail('Bipe ou digite o crachá de quem vai executar.');
  const code = normalizeBadge(badge);
  // Antes da migration do formato, um código repetido em maiúsculas e minúsculas ainda pode existir: nesse caso,
  // recusa em vez de escolher uma pessoa por acaso.
  const matches = code ? workers.filter(w => normalizeBadge(String(w.badge)) === code) : [];
  if (matches.length > 1) fail('Este crachá está repetido no cadastro de funcionários. Corrija na Engenharia antes de bipar.');
  return matches[0] ?? fail('Crachá não encontrado.');
}

const iso = (value: unknown) => (value ? (value as Date).toISOString() : null);

/** Tudo o que as regras precisam saber sobre equipes, funcionários e o usuário logado, numa consulta só (chamado nº 6). */
async function loadPeople(db: Queryable, actor: BoardActor) {
  const row = (await db.query(`select
      coalesce((select json_agg(json_build_object('id', w.id, 'name', w.name, 'badge', w.badge, 'active', w.active, 'user_id', w.user_id))
        from brsteel_pcp.workers w), '[]') workers,
      coalesce((select json_agg(json_build_object('name', t.name, 'leader_id', t.leader_id,
          'member_ids', coalesce((select json_agg(m.worker_id) from brsteel_pcp.work_team_members m where m.team_id = t.id), '[]'),
          'operation_ids', coalesce((select json_agg(o.operation_id) from brsteel_pcp.work_team_operations o where o.team_id = t.id), '[]')))
        from brsteel_pcp.work_teams t where t.status = 'aberto'), '[]') teams,
      coalesce((select json_agg(json_build_object('worker_id', x.worker_id, 'operation_id', x.operation_id))
        from brsteel_pcp.worker_operations x), '[]') worker_ops`)).rows[0] as {
    workers: Row[]; teams: { name: string; leader_id: string | null; member_ids: string[]; operation_ids: string[] }[];
    worker_ops: { worker_id: string; operation_id: string }[];
  };
  const workers = row.workers;
  const teams: KanbanTeam[] = row.teams.map(t => ({ name: String(t.name),
    leaderId: t.leader_id ?? null, memberIds: t.member_ids.map(String), operationIds: t.operation_ids.map(String) }));
  const workerOps = new Map<string, string[]>();
  for (const r of row.worker_ops) workerOps.set(String(r.worker_id), [...(workerOps.get(String(r.worker_id)) ?? []), String(r.operation_id)]);
  const me = workers.find(w => w.user_id === actor.userId && w.active);
  const kanbanActor: KanbanActor = { isAdmin: actor.isAdmin, workerId: me ? String(me.id) : null };
  return { workers, teams, workerOps, kanbanActor, me };
}

type OrderStepRow = { id: string; operation_id: string; phase_id: string; position: number; status: StepStatus;
  worker_id: string | null; predecessor_step_id: string | null; paused: boolean; waiting: boolean };

/** Contagem das partes da OP `o` (abertas: em "A produzir", em produção ou suspensas), como JSON (chamado nº 9). */
const PARTS_SQL = `(select json_build_object('total', count(*), 'open', count(*) filter (where c.status in ('a_produzir', 'produzindo', 'suspenso')),
    'concluded', count(*) filter (where c.status = 'concluido')) from brsteel_pcp.production_orders c where c.parent_order_id = o.id) parts`;

/** Lê a OP com suas OS no formato das regras, numa consulta só. `lock` trava a OP para a gravação. */
async function loadOrder(db: Queryable, orderId: string, lock: boolean): Promise<KanbanOrder & { id: string; parentId: string | null; label: string; materials: MaterialState | null; requiresMaterials: boolean }> {
  const order = (await db.query(`select o.status, o.phase_id, o.quantity, o.kind, o.parent_order_id, o.number, o.iapp_number, ${PARTS_SQL}, o.material_state,
      exists (select 1 from brsteel_pcp.production_order_batches b where b.id=o.batch_id and
        jsonb_array_length(b.params->'brSteelRecipes'->(o.sheet_id::text)->'materials') > 0) has_materials,
      (select coalesce(sum(quantity), 0) from brsteel_pcp.production_order_losses l where l.order_id = o.id) loss_total,
      coalesce((select json_agg(json_build_object('id', t.id, 'operation_id', t.operation_id, 'phase_id', op.phase_id, 'position', t.position,
          'status', t.status, 'worker_id', t.worker_id, 'predecessor_step_id', t.predecessor_step_id, 'waiting', t.waiting,
          'paused', exists (select 1 from brsteel_pcp.production_order_step_pauses p where p.step_id = t.id and p.resumed_at is null))
          order by t.position)
        from brsteel_pcp.production_order_steps t join brsteel_pcp.production_operations op on op.id = t.operation_id
        where t.order_id = o.id), '[]') steps
    from brsteel_pcp.production_orders o where o.id = $1${lock ? ' for update' : ''}`, [orderId])).rows[0] as Row | undefined;
  if (!order) throw new OperationError('NOT_FOUND', 'OP não encontrada.', 404);
  return {
    // Número da OP como a equipe conhece: o do iApp, quando ela veio de lá (mesma regra da tela).
    materials: order.material_state as MaterialState | null, requiresMaterials: Boolean(order.has_materials),
    id: orderId, label: (order.iapp_number as string) ?? String(order.number).padStart(7, '0'),
    status: order.status as KanbanOrder['status'], phaseId: (order.phase_id as string) ?? null,
    kind: order.kind as KanbanOrder['kind'], parts: order.parts as PartsCount, parentId: (order.parent_order_id as string) ?? null,
    quantity: Number(order.quantity), lossTotal: Number(order.loss_total),
    steps: (order.steps as OrderStepRow[]).map(s => ({ id: String(s.id), operationId: String(s.operation_id), phaseId: String(s.phase_id),
      position: Number(s.position), status: s.status, workerId: s.worker_id ?? null, predecessorId: s.predecessor_step_id ?? null,
      paused: Boolean(s.paused), waiting: Boolean(s.waiting) })),
  };
}

/** Quem fez o último movimento desta OP para `target` (coluna de destino gravada no evento). */
async function lastMoverOf(db: Queryable, orderId: string, target: string): Promise<string | null> {
  const row = (await db.query(`select user_id from brsteel_pcp.production_order_events
    where order_id = $1 and kind = 'move' and to_column = $2 order by created_at desc limit 1`, [orderId, target])).rows[0] as Row | undefined;
  return row ? String(row.user_id) : null;
}

/**
 * Depois que uma parte sai do quadro, a OP-mãe de corte conclui se não sobrou parte aberta e ao menos uma foi
 * concluída (chamado nº 9). Roda na mesma transação de quem tirou a parte do quadro.
 * Depende da transação SERIALIZABLE de `withOperationalWrite`: duas partes irmãs finalizadas ao mesmo tempo não
 * deixam a mãe sem concluir, porque uma das transações é refeita.
 */
async function concludeCorteMother(client: PoolClient, parentId: string | null, actor: BoardActor, workerId: string | null) {
  if (!parentId) return;
  const mother = await loadOrder(client, parentId, true);
  if (mother.status !== 'a_produzir' && mother.status !== 'produzindo') return;
  if (!isCorteMother(mother) || !corteMotherCompletes(mother.parts!)) return;
  await checkMaterials(client, parentId, 'finish', actor.userId, mother);
  await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [parentId]);
  await event(client, { orderId: parentId, kind: 'move', from: columnOf(mother), to: DONE, workerId, userId: actor.userId,
    payload: { automatic: true, reason: 'partes-concluidas' } });
  await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: parentId } });
}

async function event(client: PoolClient, row: { orderId: string; stepId?: string | null; kind: 'move' | 'start' | 'finish' | 'loss' | 'pause' | 'resume' | 'close' | 'priority';
  from?: string | null; to?: string | null; workerId?: string | null; userId: string; payload?: object }) {
  await client.query(`insert into brsteel_pcp.production_order_events (order_id, step_id, kind, from_column, to_column, worker_id, user_id, payload)
    values ($1, $2, $3, $4, $5, $6, $7, $8)`, [row.orderId, row.stepId ?? null, row.kind, row.from ?? null, row.to ?? null,
    row.workerId ?? null, row.userId, JSON.stringify(row.payload ?? {})]);
}

type People = Awaited<ReturnType<typeof loadPeople>>;
type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>;

/** OPs de uma ação em grupo (chamado nº 7), travadas sempre na mesma ordem, para dois líderes agindo juntos não se travarem. */
async function loadGroup(client: PoolClient, orderIds: readonly string[]): Promise<LoadedOrder[]> {
  // O banco trata 'A' e 'a' como a mesma OP: a lista é comparada e carregada em minúsculas.
  const ids = orderIds.map(id => id.toLowerCase());
  if (!ids.length) fail('Selecione ao menos uma OP.');
  if (ids.length > GROUP_LIMIT) fail(`Selecione no máximo ${GROUP_LIMIT} OPs por vez.`);
  if (new Set(ids).size !== ids.length) fail('A mesma OP aparece mais de uma vez na lista.');
  const orders: LoadedOrder[] = [];
  for (const id of [...ids].sort()) orders.push(await loadOrder(client, id, true));
  return orders;
}

/** Recusa de um card do grupo: diz qual OP foi e que nada foi gravado, porque a transação inteira é desfeita (chamado nº 7). */
async function inGroup<T>(order: LoadedOrder, run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof OperationError && error.code === 'INVALID_INPUT') {
      throw new OperationError('INVALID_INPUT', `OP ${order.label}: ${error.message} Nada foi gravado.`);
    }
    throw error;
  }
}

/** O que o movimento de qualquer card para `target` precisa saber, lido uma vez: pessoas e a fase de destino. */
type MoveContext = { actor: BoardActor; people: People; target: string; targetPhase: Row | undefined };

async function moveContext(client: PoolClient, actor: BoardActor, target: string): Promise<MoveContext> {
  const people = await loadPeople(client, actor);
  const targetPhase = target === DONE ? undefined : (await client.query(
    'select asks_badge, waits from brsteel_pcp.production_phases where id = $1', [target])).rows[0] as Row | undefined;
  return { actor, people, target, targetPhase };
}

/** Movimento de um card já autorizado, antes do crachá. `repeat`: o card já está na coluna (clique repetido, chamado nº 6). */
type MoveCheck = { order: LoadedOrder; repeat: boolean; asksBadge: boolean; waitStep: KanbanStep | undefined; leavingWait: KanbanStep | undefined };
type MovePlan = { executor: { workerId: string; stepId: string } | null };

/** Confere quem pode passar o card, antes de qualquer consulta ao crachá (chamado nº 6). Não grava nada. */
async function authorizeMove(client: PoolClient, ctx: MoveContext, order: LoadedOrder): Promise<MoveCheck> {
  const { actor, people, target, targetPhase } = ctx;
  // Coluna de espera não pede crachá: a OS começa sozinha, sem funcionário (chamado nº 10).
  const waitStep = target === DONE ? undefined : waitStepOf(order, target, Boolean(targetPhase?.waits));
  // Num clique repetido a OS de espera já está em execução (não é mais `waitStep`), e continua sem pedir crachá.
  const alreadyWaiting = order.steps.some(s => s.phaseId === target && s.waiting);
  const asksBadge = Boolean(targetPhase?.asks_badge) && !waitStep && !alreadyWaiting;
  // A OS de espera da fase de origem termina ao sair; para a checagem do crachá ela já conta como executada.
  const leavingWait = order.steps.find(s => s.phaseId === order.phaseId && s.waiting && s.status === 'em_execucao');
  // Clique repetido ou tela desatualizada (chamado nº 6): o card já está onde o líder pediu, então não há o que gravar.
  if (columnOf(order) === target) {
    // Quem acabou de fazer este movimento pode repeti-lo, mesmo quando o roteiro aponta outro líder (OP importada
    // do iApp com OS já executadas, fase pulada).
    const denied = repeatedMoveError(order, target, people.kanbanActor, people.teams);
    if (denied && await lastMoverOf(client, order.id, target) !== actor.userId) refuse(denied);
    return { order, repeat: true, asksBadge, waitStep, leavingWait };
  }
  refuse(moveError(order, target, people.kanbanActor, people.teams));
  return { order, repeat: false, asksBadge, waitStep, leavingWait };
}

/** Com o crachá já lido: confere quem executa e escolhe a OS que começa com ele. Clique repetido não grava nada (`null`). */
function planMove(ctx: MoveContext, check: MoveCheck, worker: Row | null): MovePlan | null {
  const { order, asksBadge, leavingWait } = check;
  const { people, target } = ctx;
  if (check.repeat) {
    const repeated = repeatedMove(order, target, worker ? String(worker.id) : null);
    if (repeated === 'taken') refuse('Este card já está nesta coluna, com outra pessoa.');
    if (repeated === 'idle') refuse('Este card já está nesta coluna. Inicie a OS pelo card.');
    return null;
  }
  // Na coluna de operação, o card só entra com quem vai executar: o líder bipa o crachá e a OS começa.
  if (!asksBadge) return { executor: null };
  const w = worker ?? fail('Bipe ou digite o crachá de quem vai executar.');
  const moved: KanbanOrder = { ...order, status: 'produzindo', phaseId: target,
    steps: order.steps.map(s => s.id === leavingWait?.id ? { ...s, status: 'executada' as const } : s) };
  const step = moved.steps.find(s => s.phaseId === target && s.status === 'aberto') ?? fail('Não há OS para iniciar nesta coluna.');
  refuse(startError(moved, step.id, String(w.id), people.workerOps.get(String(w.id)) ?? [], Boolean(w.active),
    people.kanbanActor, people.teams, true));
  return { executor: { workerId: String(w.id), stepId: step.id } };
}

/** Grava o movimento de um card já conferido: coluna, evento, auditoria e as OS que começam ou terminam com ele. */
async function writeMove(client: PoolClient, ctx: MoveContext, check: MoveCheck, executor: MovePlan['executor']) {
  const { order, waitStep, leavingWait } = check;
  const { actor, people, target } = ctx;
  const orderId = order.id;
  const from = columnOf(order);
  await checkMaterials(client, orderId, target === DONE ? 'finish' : 'start', actor.userId, order);
  if (target === DONE) {
    await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [orderId]);
    if ((!order.parentId && order.kind === 'semanal') || (order.parentId && order.kind === 'corte')) await receiveCompletedOrder(client, orderId, actor);
  } else {
    await client.query(`update brsteel_pcp.production_orders set status = 'produzindo', phase_id = $2, updated_at = now() where id = $1`, [orderId, target]);
  }
  await event(client, { orderId, kind: 'move', from, to: target, workerId: people.kanbanActor.workerId, userId: actor.userId });
  await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });
  if (target === DONE) await concludeCorteMother(client, order.parentId, actor, people.kanbanActor.workerId);
  // Chamado nº 10: saindo de uma coluna de espera, a espera termina; entrando numa, ela começa sozinha.
  if (leavingWait) {
    await client.query(`update brsteel_pcp.production_order_steps set status = 'executada', finished_at = now() where id = $1`, [leavingWait.id]);
    await event(client, { orderId, stepId: leavingWait.id, kind: 'finish', userId: actor.userId, payload: { automatic: true, waiting: true } });
    await recordWriteAudit(client, { operation: 'pcp.finishStep', actor, target: { collection: 'pcp.orderSteps', id: leavingWait.id } });
  }
  if (waitStep) {
    await client.query(`update brsteel_pcp.production_order_steps set status = 'em_execucao', waiting = true, started_at = now() where id = $1`, [waitStep.id]);
    await event(client, { orderId, stepId: waitStep.id, kind: 'start', userId: actor.userId, payload: { automatic: true, waiting: true } });
    await recordWriteAudit(client, { operation: 'pcp.startStep', actor, target: { collection: 'pcp.orderSteps', id: waitStep.id } });
  }
  if (executor) {
    await client.query(startExecution,
      [executor.stepId, executor.workerId]);
    await event(client, { orderId, stepId: executor.stepId, kind: 'start', workerId: executor.workerId, userId: actor.userId, payload: { badge: true } });
    await recordWriteAudit(client, { operation: 'pcp.startStep', actor, target: { collection: 'pcp.orderSteps', id: executor.stepId } });
  }
}

/** Finaliza a OS `stepId` da OP já travada: confere, grava e, se era a última OS, conclui a OP e a mãe de corte (chamados nº 8 e 9). */
async function finishStepOf(client: PoolClient, actor: BoardActor, people: People, order: LoadedOrder, stepId: string, input: FinishInput) {
  const orderId = order.id;
  refuse(finishError(order, stepId, people.kanbanActor, people.teams, input.lossQuantity));
  if (input.lossQuantity > 0) {
    if (!input.lossReasonId) refuse('Informe o motivo da perda.');
    const reason = (await client.query('select 1 from brsteel_pcp.loss_reasons where id = $1 and active', [input.lossReasonId])).rowCount;
    if (!reason) refuse('Motivo de perda não encontrado.');
  }
  const workerId = order.steps.find(s => s.id === stepId)!.workerId;
  // Finalizar uma OS pausada fecha a pausa no mesmo instante.
  await client.query(`update brsteel_pcp.production_order_step_pauses set resumed_at = now(), resumed_by = $2
    where step_id = $1 and resumed_at is null`, [stepId, actor.userId]);
  await finishExecution(client, stepId, input.notes);
  await event(client, { orderId, stepId, kind: 'finish', workerId, userId: actor.userId, payload: input.notes ? { notes: input.notes } : {} });
  if (input.lossQuantity > 0) {
    await client.query(`insert into brsteel_pcp.production_order_losses (order_id, step_id, quantity, reason_id, notes, created_by)
      values ($1, $2, $3, $4, $5, $6)`, [orderId, stepId, input.lossQuantity, input.lossReasonId, input.notes, actor.userId]);
    await event(client, { orderId, stepId, kind: 'loss', workerId, userId: actor.userId, payload: { quantity: input.lossQuantity, reasonId: input.lossReasonId } });
  }
  // Chamado nº 8: a OS finalizada era a última do roteiro, então a OP vai para Concluído na mesma transação.
  if (finishCompletesOrder(order, stepId)) {
    await checkMaterials(client, orderId, 'finish', actor.userId, order);
    await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [orderId]);
    if ((!order.parentId && order.kind === 'semanal') || (order.parentId && order.kind === 'corte')) await receiveCompletedOrder(client, orderId, actor);
    await event(client, { orderId, kind: 'move', from: columnOf(order), to: DONE, workerId, userId: actor.userId, payload: { automatic: true } });
    await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });
    await concludeCorteMother(client, order.parentId, actor, workerId);
  } else {
    await client.query('update brsteel_pcp.production_orders set updated_at = now() where id = $1', [orderId]);
  }
  await recordWriteAudit(client, { operation: 'pcp.finishStep', actor, target: { collection: 'pcp.orderSteps', id: stepId } });
}

export function createPostgresKanbanRepository(pool: Pool): KanbanRepository {
  return {
    async board(actor: BoardActor) {
      const client = await pool.connect();
      try {
        await client.query('begin isolation level repeatable read read only');
        // Cadastros que o quadro usa, numa consulta só: cada consulta é uma viagem ao banco (chamado nº 6).
        const ref = (await client.query(`select transaction_timestamp() as_of,
            coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'asks_badge', p.asks_badge, 'waits', p.waits) order by l.name, p.position)
              from brsteel_pcp.production_phases p join brsteel_pcp.production_lines l on l.id = p.line_id where l.active), '[]') phases,
            coalesce((select json_agg(json_build_object('id', r.id, 'name', r.name) order by r.name)
              from brsteel_pcp.loss_reasons r where r.active), '[]') reasons,
            coalesce((select json_agg(json_build_object('weekday', w.weekday, 'starts_at', w.starts_at, 'ends_at', w.ends_at))
              from brsteel_pcp.work_periods w), '[]') periods,
            coalesce((select json_agg(h.day::text) from brsteel_pcp.holidays h), '[]') holidays`)).rows[0] as {
          as_of: Date; phases: { id: string; name: string; asks_badge: boolean; waits: boolean }[]; reasons: { id: string; name: string }[];
          periods: { weekday: number; starts_at: string; ends_at: string }[]; holidays: string[];
        };
        const phases = ref.phases;
        // Quadro do dia a dia: o que está em produção e os últimos concluídos.
        const orders = (await client.query(`select cards.*,
            case when $1::boolean and cards.status='concluido' and cards.kind='semanal' and cards.parent_number is null then
              coalesce((select json_agg(json_build_object('code', l.code, 'quantity', l.body->'quantity',
                'remaining', l.body->'remaining', 'pending', l.body->>'status'='pending') order by l.code)
                from brsteel_finished.lots l where l.sku=cards.sku and l.body->>'op'=cards.id::text
                  and l.body->>'status'<>'void'), '[]'::json)
            end receipts from (
            select o.id, o.number, o.iapp_number, o.kind, o.sku, o.description, o.quantity, o.status, o.phase_id, o.created_at, o.updated_at,
              exists (select 1 from brsteel_pcp.production_order_batches b where b.id=o.batch_id and
                jsonb_array_length(b.params->'brSteelRecipes'->(o.sheet_id::text)->'materials') > 0) has_materials,
              o.priority, o.origin, o.bling_order_number, (select m.number from brsteel_pcp.production_orders m where m.id = o.parent_order_id) parent_number,
              (select coalesce(sum(quantity), 0) from brsteel_pcp.production_order_losses l where l.order_id = o.id) loss_total, ${PARTS_SQL}
            from brsteel_pcp.production_orders o where o.status in ('a_produzir', 'produzindo')
            union all
            select * from (select o.id, o.number, o.iapp_number, o.kind, o.sku, o.description, o.quantity, o.status, o.phase_id, o.created_at, o.updated_at,
              exists (select 1 from brsteel_pcp.production_order_batches b where b.id=o.batch_id and
                jsonb_array_length(b.params->'brSteelRecipes'->(o.sheet_id::text)->'materials') > 0) has_materials,
              o.priority, o.origin, o.bling_order_number, (select m.number from brsteel_pcp.production_orders m where m.id = o.parent_order_id) parent_number,
              (select coalesce(sum(quantity), 0) from brsteel_pcp.production_order_losses l where l.order_id = o.id) loss_total, ${PARTS_SQL}
              from brsteel_pcp.production_orders o where o.status = 'concluido' order by o.updated_at desc, o.number desc limit 50) done
          ) cards order by number`, [!!actor.showReceipts])).rows as Row[];
        const ids = orders.map(o => o.id);
        const steps = (await client.query(`select t.id, t.order_id, t.operation_id, op.name as operation_name, op.phase_id, t.position, t.status,
            t.worker_id, w.name as worker_name, t.started_at, t.finished_at, t.notes, t.predecessor_step_id, t.imported, t.waiting,
            t.cost_snapshot is not null as timed
          from brsteel_pcp.production_order_steps t join brsteel_pcp.production_operations op on op.id = t.operation_id
          left join brsteel_pcp.workers w on w.id = t.worker_id where t.order_id = any($1) order by t.position`, [ids])).rows as Row[];
        const losses = (await client.query(`select l.order_id, l.quantity, r.name as reason, l.notes, l.created_at
          from brsteel_pcp.production_order_losses l join brsteel_pcp.loss_reasons r on r.id = l.reason_id
          where l.order_id = any($1) order by l.created_at`, [ids])).rows as Row[];
        const pauses = (await client.query(`select step_id, paused_at, resumed_at from brsteel_pcp.production_order_step_pauses
          where order_id = any($1) order by paused_at`, [ids])).rows as Row[];
        const reasons = ref.reasons;
        const periods: WorkPeriod[] = ref.periods
          .map(p => ({ weekday: Number(p.weekday), startsAt: String(p.starts_at).slice(0, 5), endsAt: String(p.ends_at).slice(0, 5) }));
        const holidays = new Set(ref.holidays.map(String));
        const people = await loadPeople(client, actor);
        await client.query('commit');

        const workerName = new Map(people.workers.map(w => [String(w.id), String(w.name)]));
        const now = new Date();
        const minutes = (from: unknown, to: unknown) => (from ? businessMinutes(from as Date, (to as Date) ?? now, periods, holidays) : null);
        const cards: BoardCard[] = orders.map(o => {
          const orderSteps = steps.filter(s => s.order_id === o.id);
          const state: KanbanOrder = {
            status: o.status as KanbanOrder['status'], phaseId: (o.phase_id as string) ?? null, quantity: Number(o.quantity), lossTotal: Number(o.loss_total),
            kind: o.kind as KanbanOrder['kind'], parts: o.parts as PartsCount,
            steps: orderSteps.map(s => ({ id: String(s.id), operationId: String(s.operation_id), phaseId: String(s.phase_id), position: Number(s.position),
              status: s.status as KanbanOrder['steps'][number]['status'], workerId: (s.worker_id as string) ?? null, predecessorId: (s.predecessor_step_id as string) ?? null,
              paused: pauses.some(p => p.step_id === s.id && !p.resumed_at), waiting: Boolean(s.waiting) })),
          };
          const target = nextColumn(state);
          // Chamados nº 3 e 4: a recusa vira o motivo mostrado no card, em vez de só esconder o botão.
          const moveRefusal = target ? moveError(state, target, people.kanbanActor, people.teams) : null;
          const startable = state.steps.find(s => s.phaseId === state.phaseId && s.status === 'aberto');
          const eligible = startable ? people.workers.filter(w => !startError(state, startable.id, String(w.id),
            people.workerOps.get(String(w.id)) ?? [], Boolean(w.active), people.kanbanActor, people.teams)) : [];
          const running = state.steps.find(s => s.status === 'em_execucao');
          const boardSteps = orderSteps.map((s, i) => {
            const stepPauses = pauses.filter(p => p.step_id === s.id);
            // O quadro acompanha correções de horários. Só o custo do lote preserva a duração original.
            const waiting = Boolean(s.waiting);
            const end = (s.finished_at as Date | null) ?? now;
            const timing = !waiting && s.timed && s.started_at
              ? productiveTime(s.started_at as Date, end, stepPauses.map(p => ({
                  start: iso(p.paused_at)!, end: iso(p.resumed_at) ?? end.toISOString(),
                })), periods, holidays)
              : null;
            const pausedMinutes = timing ? Math.round(timing.pausedMs / 60000)
              : stepPauses.reduce((n, p) => n + (minutes(p.paused_at, p.resumed_at ?? s.finished_at ?? null) ?? 0), 0);
            const run = timing ? null : minutes(s.started_at, s.finished_at ?? null);
            const before = i > 0 && orderSteps[i - 1].finished_at ? minutes(orderSteps[i - 1].finished_at, s.started_at ?? null) : null;
            const open = s.status === 'em_execucao' ? stepPauses.find(p => !p.resumed_at) : undefined;
            return { id: String(s.id), operationName: String(s.operation_name), phaseId: String(s.phase_id), position: Number(s.position),
              status: s.status as BoardCard['steps'][number]['status'], workerName: s.worker_id ? workerName.get(String(s.worker_id)) ?? null : null,
              startedAt: iso(s.started_at), finishedAt: iso(s.finished_at), notes: (s.notes as string) ?? null,
              // A espera vai do fim da OS anterior até o início desta; se ela ainda não começou, até agora.
              // OS de espera (chamado nº 10): o tempo na coluna conta como espera, não como execução.
              waitMinutes: waiting ? (before ?? 0) + (run ?? 0) : before,
              runMinutes: timing?.activeMs != null ? Math.round(timing.activeMs / 60000) : waiting || run === null ? null : Math.max(0, run - pausedMinutes),
              pausedMinutes, pausedSince: open ? iso(open.paused_at) : null,
              imported: Boolean(s.imported), waiting };
          });
          return {
            id: String(o.id), number: Number(o.number), iappNumber: (o.iapp_number as string) ?? null,
            urgent: o.priority === 'urgente', origin: o.origin as BoardCard['origin'], salesOrderNumber: (o.bling_order_number as string) ?? null,
            parentNumber: o.parent_number == null ? null : Number(o.parent_number),
            parts: (o.parts as PartsCount).total > 0 ? (o.parts as PartsCount) : null, kind: o.kind as OrderKind, sku: String(o.sku), description: (o.description as string) ?? null,
            ...(o.receipts ? { receipts: o.receipts as BoardCard['receipts'] } : {}),
            ...(o.has_materials ? { hasMaterials: true } : {}),
            quantity: state.quantity, currentQuantity: currentQuantity(state), column: columnOf(state), createdAt: iso(o.created_at)!,
            steps: boardSteps,
            totals: { runMinutes: boardSteps.reduce((n, t) => n + (t.runMinutes ?? 0), 0), waitMinutes: boardSteps.reduce((n, t) => n + (t.waitMinutes ?? 0) + t.pausedMinutes, 0) },
            losses: losses.filter(l => l.order_id === o.id).map(l => ({ quantity: Number(l.quantity), reason: String(l.reason), notes: (l.notes as string) ?? null, createdAt: iso(l.created_at)! })),
            allowed: {
              moveTo: target && !moveRefusal ? target : null,
              moveBlocked: moveRefusal,
              start: startable && eligible.length ? { stepId: startable.id, workers: eligible.map(w => ({ id: String(w.id), name: String(w.name) })) } : null,
              finishStepId: running && !finishError(state, running.id, people.kanbanActor, people.teams, 0) ? running.id : null,
              pauseStepId: running && !pauseError(state, running.id, true, people.kanbanActor, people.teams) ? running.id : null,
              resumeStepId: running && !pauseError(state, running.id, false, people.kanbanActor, people.teams) ? running.id : null,
              close: !closeError(state, people.kanbanActor),
              setUrgent: !priorityError(state, people.kanbanActor),
            },
          };
        });
        const board: Board = {
          columns: [{ key: TODO, name: 'A produzir', asksBadge: false },
            ...phases.map(p => ({ key: String(p.id), name: String(p.name), asksBadge: Boolean(p.asks_badge) && !p.waits })), { key: DONE, name: 'Concluído', asksBadge: false }],
          cards: cards.sort(queueOrder), lossReasons: reasons.map(r => ({ id: String(r.id), name: String(r.name) })),
          actorWorker: people.me ? { id: String(people.me.id), name: String(people.me.name) } : null,
        };
        // `asOf` é o instante da leitura no banco: a tela compara leituras e gravações pelo mesmo relógio (chamado nº 6).
        return result(board, 'postgres', [], null, ref.as_of.toISOString());
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async move(orderId: string, target: string, actor: BoardActor, badge?: string | null) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const ctx = await moveContext(client, actor, target);
        const check = await authorizeMove(client, ctx, order);
        // O crachá só é lido depois da autorização (chamado nº 6).
        const plan = planMove(ctx, check, check.asksBadge ? workerByBadge(ctx.people.workers, badge) : null);
        if (plan) await writeMove(client, ctx, check, plan.executor);
        return result(null, 'postgres');
      }, target === DONE ? { serializeOn: finishedWriteLock } : {});
    },

    async moveMany(orderIds: string[], target: string, actor: BoardActor, badge: string | null) {
      return withOperationalWrite(pool, async client => {
        const orders = await loadGroup(client, orderIds);
        const ctx = await moveContext(client, actor, target);
        // Autorização de todos os cards antes de qualquer consulta ao crachá (chamado nº 6).
        const checks: MoveCheck[] = [];
        for (const order of orders) checks.push(await inGroup(order, () => authorizeMove(client, ctx, order)));
        const worker = checks.some(c => c.asksBadge) ? workerByBadge(ctx.people.workers, badge) : null;
        const plans: (MovePlan | null)[] = [];
        for (const check of checks) plans.push(await inGroup(check.order, () => planMove(ctx, check, check.asksBadge ? worker : null)));
        // Só grava depois que todos os cards passaram nas conferências.
        for (let i = 0; i < checks.length; i++) {
          const plan = plans[i];
          if (plan) await writeMove(client, ctx, checks[i], plan.executor);
        }
        return result(null, 'postgres');
      }, target === DONE ? { serializeOn: finishedWriteLock } : {});
    },

    async start(orderId: string, stepId: string, workerId: string, actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        const worker = people.workers.find(w => String(w.id) === workerId);
        if (!worker) throw new OperationError('NOT_FOUND', 'Funcionário não encontrado.', 404);
        await checkMaterials(client, orderId, 'start', actor.userId, order);
        refuse(startError(order, stepId, workerId, people.workerOps.get(workerId) ?? [], Boolean(worker.active), people.kanbanActor, people.teams));
        await client.query(startExecution, [stepId, workerId]);
        await client.query(`update brsteel_pcp.production_orders set status = 'produzindo', updated_at = now() where id = $1`, [orderId]);
        await event(client, { orderId, stepId, kind: 'start', workerId, userId: actor.userId });
        await recordWriteAudit(client, { operation: 'pcp.startStep', actor, target: { collection: 'pcp.orderSteps', id: stepId } });
        return result(null, 'postgres');
      });
    },

    async finish(orderId: string, stepId: string, input: FinishInput, actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        await finishStepOf(client, actor, people, order, stepId, input);
        return result(null, 'postgres');
      }, { serializeOn: finishedWriteLock });
    },

    async finishMany(items: { orderId: string; stepId: string }[], actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const orders = await loadGroup(client, items.map(i => i.orderId));
        const people = await loadPeople(client, actor);
        const stepOf = new Map(items.map(i => [i.orderId.toLowerCase(), i.stepId]));
        // Finalizar em grupo é sempre sem perda e sem observação; a parte que teve perda é finalizada sozinha.
        for (const order of orders) {
          await inGroup(order, () => finishStepOf(client, actor, people, order, stepOf.get(order.id)!, { lossQuantity: 0, lossReasonId: null, notes: null }));
        }
        return result(null, 'postgres');
      }, { serializeOn: finishedWriteLock });
    },

    async pause(orderId: string, stepId: string, actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        refuse(pauseError(order, stepId, true, people.kanbanActor, people.teams));
        await client.query(`insert into brsteel_pcp.production_order_step_pauses (order_id, step_id, paused_by) values ($1, $2, $3)`,
          [orderId, stepId, actor.userId]);
        await event(client, { orderId, stepId, kind: 'pause', workerId: order.steps.find(s => s.id === stepId)!.workerId, userId: actor.userId });
        await recordWriteAudit(client, { operation: 'pcp.pauseStep', actor, target: { collection: 'pcp.orderSteps', id: stepId } });
        return result(null, 'postgres');
      });
    },

    async resume(orderId: string, stepId: string, actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        refuse(pauseError(order, stepId, false, people.kanbanActor, people.teams));
        await client.query(`update brsteel_pcp.production_order_step_pauses set resumed_at = now(), resumed_by = $2
          where step_id = $1 and resumed_at is null`, [stepId, actor.userId]);
        await event(client, { orderId, stepId, kind: 'resume', workerId: order.steps.find(s => s.id === stepId)!.workerId, userId: actor.userId });
        await recordWriteAudit(client, { operation: 'pcp.resumeStep', actor, target: { collection: 'pcp.orderSteps', id: stepId } });
        return result(null, 'postgres');
      });
    },

    async close(orderId: string, actor: BoardActor, reason: string) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        refuse(closeError(order, people.kanbanActor));
        // As partes ainda abertas saem junto; as concluídas ou já encerradas ficam como estão (chamado nº 9).
        const openParts = (await client.query(`select id, coalesce(phase_id::text, 'a_produzir') as column_key from brsteel_pcp.production_orders
          where parent_order_id = $1 and status in ('a_produzir', 'produzindo', 'suspenso') order by number for update`, [orderId])).rows as Row[];
        const targets = [{ id: orderId, from: columnOf(order), payload: { reason } as object },
          ...openParts.map(p => ({ id: String(p.id), from: String(p.column_key), payload: { reason, parentOrderId: orderId } as object }))];
        for (const target of targets) {
          await checkMaterials(client, target.id, 'cancel', actor.userId);
          await client.query(`update brsteel_pcp.production_orders set status = 'encerrado', updated_at = now() where id = $1`, [target.id]);
          await event(client, { orderId: target.id, kind: 'close', from: target.from, workerId: people.kanbanActor.workerId, userId: actor.userId,
            payload: target.payload });
          await recordWriteAudit(client, { operation: 'pcp.closeOrder', actor, target: { collection: 'pcp.orders', id: target.id } });
        }
        // Encerrar a última parte aberta pode concluir a OP-mãe de corte.
        await concludeCorteMother(client, order.parentId, actor, people.kanbanActor.workerId);
        return result(null, 'postgres');
      });
    },

    async setPriority(orderId: string, urgent: boolean, actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        refuse(priorityError(order, people.kanbanActor));
        const to = urgent ? 'urgente' : 'estoque';
        // As partes para o corte acompanham a OP mãe.
        const targets = (await client.query(`select id, priority from brsteel_pcp.production_orders
          where (id = $1 or parent_order_id = $1) and status in ('a_produzir', 'produzindo') order by number for update`, [orderId])).rows as Row[];
        for (const target of targets.filter(t => t.priority !== to)) {
          await client.query('update brsteel_pcp.production_orders set priority = $2, updated_at = now() where id = $1', [target.id, to]);
          await event(client, { orderId: String(target.id), kind: 'priority', workerId: people.kanbanActor.workerId, userId: actor.userId,
            payload: { from: target.priority, to, ...(target.id === orderId ? {} : { parentOrderId: orderId }) } });
          await recordWriteAudit(client, { operation: 'pcp.setOrderPriority', actor, target: { collection: 'pcp.orders', id: String(target.id) } });
        }
        return result(null, 'postgres');
      });
    },
  };
}
