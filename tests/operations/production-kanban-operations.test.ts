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
// Com letras, para a variante em maiúsculas ser outro texto.
const ORDER_HEX = 'abcdefab-abcd-4bcd-8bcd-abcdefabcdef';
const STEP = '22222222-2222-4222-8222-222222222222';
const PHASE = '33333333-3333-4333-8333-333333333333';
const WORKER = '44444444-4444-4444-8444-444444444444';
const ORDER2 = '55555555-5555-4555-8555-555555555555';
const STEP2 = '66666666-6666-4666-8666-666666666666';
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
    ['moveMany', { orderIds: [ORDER, ORDER2], target: PHASE, badge: 'K-01' }],
    ['finishMany', { items: [{ orderId: ORDER, stepId: STEP }, { orderId: ORDER2, stepId: STEP2 }] }],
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

describe('Kanban de OPs: ações em grupo (chamado nº 7)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

  it('passar em grupo aceita de 1 a 100 OPs, sem repetir', async () => {
    const { repository, calls } = fakeRepository();
    const ops = createKanbanOperations(repository);
    await expect(ops.moveMany(ctx, { orderIds: [], target: PHASE, badge: 'K-01' })).rejects.toThrow();
    await expect(ops.moveMany(ctx, { orderIds: ids(101), target: PHASE, badge: 'K-01' })).rejects.toThrow();
    await expect(ops.moveMany(ctx, { orderIds: [ORDER, ORDER], target: PHASE, badge: 'K-01' })).rejects.toThrow('mais de uma vez');
    await expect(ops.moveMany(ctx, { orderIds: [ORDER_HEX, ORDER_HEX.toUpperCase()], target: PHASE, badge: 'K-01' })).rejects.toThrow('mais de uma vez');
    expect(calls).toEqual([]);
    await ops.moveMany(ctx, { orderIds: ids(100), target: PHASE, badge: 'K-01' });
    expect(calls).toEqual(['moveMany', 'board']);
  });

  it('finalizar em grupo aceita de 1 a 100 OPs, sem repetir a OP', async () => {
    const { repository, calls } = fakeRepository();
    const ops = createKanbanOperations(repository);
    await expect(ops.finishMany(ctx, { items: [] })).rejects.toThrow();
    await expect(ops.finishMany(ctx, { items: ids(101).map(orderId => ({ orderId, stepId: STEP })) })).rejects.toThrow();
    await expect(ops.finishMany(ctx, { items: [{ orderId: ORDER, stepId: STEP }, { orderId: ORDER, stepId: STEP2 }] })).rejects.toThrow('mais de uma vez');
    await expect(ops.finishMany(ctx, { items: [{ orderId: ORDER_HEX, stepId: STEP }, { orderId: ORDER_HEX.toUpperCase(), stepId: STEP2 }] })).rejects.toThrow('mais de uma vez');
    expect(calls).toEqual([]);
  });

  it('sem permissão de gravação, não grava em grupo', async () => {
    const { repository, calls } = fakeRepository();
    const readOnly = { ...ctx, capabilities: ['producao:read'] as AccessContext['capabilities'] };
    await expect(createKanbanOperations(repository).moveMany(readOnly, { orderIds: [ORDER], target: PHASE, badge: 'K-01' })).rejects.toThrow();
    await expect(createKanbanOperations(repository).finishMany(readOnly, { items: [{ orderId: ORDER, stepId: STEP }] })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
