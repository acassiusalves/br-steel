import { describe, expect, it } from 'vitest';
import { createKanbanOperations } from '@/server/operations/production-kanban';
import { result } from '@/server/operations/common';
import { pagePermissions } from '@/lib/permissions';
import type { AccessContext } from '@/server/access/types';
import type { Board, KanbanRepository } from '@/server/persistence/pcp-kanban-contract';

const ctx: AccessContext = {
  actor: { userId: 'u-admin', role: 'Administrador', source: 'web' }, active: true,
  capabilities: ['producao:read', 'producao:write'], permissions: pagePermissions, inactivePages: [],
};
const ORDER = '11111111-1111-4111-8111-111111111111';
const STEP = '22222222-2222-4222-8222-222222222222';
const PHASE = '33333333-3333-4333-8333-333333333333';
const WORKER = '44444444-4444-4444-8444-444444444444';
const READ_AT = '2026-12-10T12:00:00.000Z';

function fakeRepository() {
  const calls: string[] = [];
  const write = (name: string) => async () => { calls.push(name); return result(null, 'postgres'); };
  const repository: KanbanRepository = {
    board: async () => { calls.push('board'); return result<Board>({ columns: [], cards: [], lossReasons: [], actorWorker: null }, 'postgres', [], null, READ_AT); },
    move: write('move'), moveMany: write('moveMany'), start: write('start'), finish: write('finish'), finishMany: write('finishMany'), pause: write('pause'), resume: write('resume'),
    close: write('close'), setPriority: write('setPriority'),
  };
  return { repository, calls };
}

describe('Kanban de OPs: cada gravação devolve o quadro atualizado (chamado nº 6)', () => {
  it.each([
    ['move', { orderId: ORDER, target: PHASE, badge: 'K-01' }],
    ['start', { orderId: ORDER, stepId: STEP, workerId: WORKER }],
    ['finish', { orderId: ORDER, stepId: STEP, finish: { lossQuantity: 0, lossReasonId: null, notes: null } }],
    ['pause', { orderId: ORDER, stepId: STEP, pause: true }],
    ['pause', { orderId: ORDER, stepId: STEP, pause: false }],
    ['close', { orderId: ORDER, reason: 'OP duplicada' }],
    ['priority', { orderId: ORDER, urgent: true }],
  ] as const)('%s grava e depois lê o quadro', async (action, input) => {
    const { repository, calls } = fakeRepository();
    const response = await createKanbanOperations(repository)[action](ctx, input);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe('board');
    expect(response.asOf).toBe(READ_AT);
  });

  it('encerrar exige motivo de pelo menos 3 caracteres', async () => {
    const { repository, calls } = fakeRepository();
    const ops = createKanbanOperations(repository);
    await expect(ops.close(ctx, { orderId: ORDER })).rejects.toThrow();
    await expect(ops.close(ctx, { orderId: ORDER, reason: '  a ' })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('sem permissão de leitura, não grava nem lê', async () => {
    const { repository, calls } = fakeRepository();
    await expect(createKanbanOperations(repository).close({ ...ctx, capabilities: ['producao:write'] }, { orderId: ORDER, reason: 'OP duplicada' })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('não lê o quadro quando a gravação é recusada', async () => {
    const { repository, calls } = fakeRepository();
    repository.move = async () => { calls.push('move'); throw new Error('Recusado.'); };
    await expect(createKanbanOperations(repository).move(ctx, { orderId: ORDER, target: PHASE, badge: null })).rejects.toThrow('Recusado.');
    expect(calls).toEqual(['move']);
  });
});
