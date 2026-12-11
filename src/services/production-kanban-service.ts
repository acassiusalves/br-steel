import { fetchOperation, notifyOperationsChanged } from '@/lib/operation-client';
import type { Board, BoardSnapshot, FinishInput } from '@/server/persistence/pcp-kanban-contract';

const path = '/api/operations/production-kanban';

async function snapshot(init?: RequestInit): Promise<BoardSnapshot> {
  const result = await fetchOperation<Board>(path, init);
  return { board: result.data, asOf: result.asOf };
}

/**
 * A gravação devolve o quadro já atualizado (chamado nº 6). Recusada, a tela provavelmente estava desatualizada:
 * a assinatura do quadro é avisada para recarregar.
 */
async function post(action: string, data: unknown): Promise<BoardSnapshot> {
  try {
    return await snapshot({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, data }) });
  } catch (error) {
    notifyOperationsChanged();
    throw error;
  }
}

export const getBoard = () => snapshot();
export const moveCard = (orderId: string, target: string, badge: string | null = null) => post('move', { orderId, target, badge });
/** Passa várias partes de uma vez, com um crachá só; uma recusa desfaz o grupo inteiro (chamado nº 7). */
export const moveCards = (orderIds: string[], target: string, badge: string | null) => post('moveMany', { orderIds, target, badge });
/** Finaliza a OS de várias partes de uma vez, sem perda; uma recusa desfaz o grupo inteiro (chamado nº 7). */
export const finishSteps = (items: { orderId: string; stepId: string }[]) => post('finishMany', { items });
export const startStep = (orderId: string, stepId: string, workerId: string) => post('start', { orderId, stepId, workerId });
export const pauseStep = (orderId: string, stepId: string, pause: boolean) => post('pause', { orderId, stepId, pause });
export const closeOrder = (orderId: string, reason: string) => post('close', { orderId, reason });
export const setUrgent = (orderId: string, urgent: boolean) => post('priority', { orderId, urgent });
export const finishStep = (orderId: string, stepId: string, finish: FinishInput) => post('finish', { orderId, stepId, finish });
