import type { OperationResult } from '@/types/operations';
import type { StepStatus } from '@/lib/pcp/kanban-rules';
import type { OrderKind } from '@/lib/pcp/op-generator';
import type { WriteActor } from './write-audit';

/** `asksBadge`: ao passar o card para esta coluna, o líder bipa o crachá de quem executa e a OS já começa. */
export type BoardColumn = { key: string; name: string; asksBadge: boolean };
export type BoardStep = {
  id: string; operationName: string; phaseId: string; position: number; status: StepStatus;
  workerName: string | null; startedAt: string | null; finishedAt: string | null; notes: string | null;
  /** Minutos úteis (expediente, sem feriados) entre o fim da OS anterior e o início desta. */
  waitMinutes: number | null;
  /** Minutos úteis de execução, sem as pausas; numa OS em andamento, até agora. */
  runMinutes: number | null;
  /** Minutos úteis em pausa (contam como espera). */
  pausedMinutes: number;
  /** Início da pausa aberta, quando a OS está pausada. */
  pausedSince: string | null;
  /** OS trazida do iApp já iniciada: sem funcionário e sem horário de início. */
  imported: boolean;
  /** OS de espera (chamado nº 10): começa e termina sozinha, sem funcionário; o tempo conta como espera. */
  waiting: boolean;
};
export type BoardLoss = { quantity: number; reason: string; notes: string | null; createdAt: string };
export type BoardCard = {
  hasMaterials?: boolean;
  receipts?: { code: string; quantity: number; remaining: number; pending: boolean }[];
  id: string; number: number; /** Número da OP no iApp, quando ela veio de lá. */ iappNumber: string | null; kind: OrderKind; sku: string; description: string | null; quantity: number; currentQuantity: number;
  column: string; createdAt: string; steps: BoardStep[]; losses: BoardLoss[];
  /** Urgente vem primeiro na coluna. */
  urgent: boolean;
  /** Como a OP nasceu e, se veio de pedido de venda do Bling, o número do pedido. */
  origin: 'fila' | 'avulsa' | 'pedido' | 'iapp'; salesOrderNumber: string | null;
  /** Número da OP mãe, quando esta é uma parte para o corte. */
  parentNumber: number | null;
  /** Partes para o corte desta OP (chamado nº 9); null quando ela não tem partes. */
  parts: { total: number; open: number; concluded: number } | null;
  /** Soma dos tempos úteis de execução e de espera das OS (a espera inclui as pausas). */
  totals: { runMinutes: number; waitMinutes: number };
  /** O que o usuário logado pode fazer neste card agora. */
  allowed: {
    moveTo: string | null; start: { stepId: string; workers: { id: string; name: string }[] } | null; finishStepId: string | null;
    /** Por que o card não passa adiante, quando há próxima coluna mas o usuário não pode movê-lo (chamados nº 3 e 4). */
    moveBlocked: string | null;
    /** OS em execução que o usuário pode pausar ou retomar. */
    pauseStepId: string | null; resumeStepId: string | null;
    /** O administrador pode encerrar a OP, em qualquer coluna do quadro (chamado nº 9). */
    close: boolean;
    /** O administrador pode marcar ou tirar a urgência. */
    setUrgent: boolean;
  };
};
export type Board = {
  columns: BoardColumn[]; cards: BoardCard[]; lossReasons: { id: string; name: string }[];
  /** Funcionário vinculado ao usuário logado; sem ele, só administradores agem no quadro. */
  actorWorker: { id: string; name: string } | null;
};

/** Quadro com o instante da leitura no banco: a tela fica sempre com o mais novo (chamado nº 6). */
export type BoardSnapshot = { board: Board; asOf: string };

/** Quem está agindo: o usuário da sessão; o funcionário é encontrado pelo vínculo `workers.user_id`. */
export type BoardActor = WriteActor & { isAdmin: boolean; showReceipts?: boolean };
export type FinishInput = { lossQuantity: number; lossReasonId: string | null; notes: string | null };

export interface KanbanRepository {
  board(actor: BoardActor): Promise<OperationResult<Board>>;
  /** Na coluna que pede crachá, `badge` é obrigatório: identifica quem executa e a OS já começa. */
  move(orderId: string, target: string, actor: BoardActor, badge?: string | null): Promise<OperationResult<null>>;
  /** Passa várias OPs para `target` numa transação só: uma recusa desfaz o grupo inteiro (chamado nº 7).
   *  Numa coluna com crachá, a OS de cada OP começa com o funcionário do crachá. */
  moveMany(orderIds: string[], target: string, actor: BoardActor, badge: string | null): Promise<OperationResult<null>>;
  start(orderId: string, stepId: string, workerId: string, actor: BoardActor): Promise<OperationResult<null>>;
  finish(orderId: string, stepId: string, input: FinishInput, actor: BoardActor): Promise<OperationResult<null>>;
  /** Finaliza a OS indicada em cada OP, sem perda e sem observação, numa transação só: uma recusa desfaz o grupo inteiro (chamado nº 7). */
  finishMany(items: { orderId: string; stepId: string }[], actor: BoardActor): Promise<OperationResult<null>>;
  pause(orderId: string, stepId: string, actor: BoardActor): Promise<OperationResult<null>>;
  resume(orderId: string, stepId: string, actor: BoardActor): Promise<OperationResult<null>>;
  /** Encerra a OP em qualquer coluna do quadro, com motivo; as partes ainda abertas saem junto (chamado nº 9). */
  close(orderId: string, actor: BoardActor, reason: string): Promise<OperationResult<null>>;
  /** Marca ou tira a urgência da OP e das OPs filhas que ainda estão no quadro. */
  setPriority(orderId: string, urgent: boolean, actor: BoardActor): Promise<OperationResult<null>>;
}
