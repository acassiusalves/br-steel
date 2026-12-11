/**
 * Regras do Kanban de OPs, sem acesso a banco. Seguem o que foi mostrado no iApp na reunião de
 * 10/11/2026: o card só avança quando a OS da fase terminou; só o líder da fase passa o card adiante
 * (é a conferência de quantidade e qualidade); só quem iniciou a OS a finaliza. Exceções: ao finalizar a
 * última OS do roteiro, a OP vai sozinha para Concluído (chamado nº 8); a OP-mãe de corte não anda pelo
 * quadro e conclui quando as partes terminam (chamado nº 9).
 */

export type StepStatus = 'aberto' | 'em_execucao' | 'executada';
export type KanbanStep = {
  id: string; operationId: string; phaseId: string; position: number; status: StepStatus;
  workerId: string | null; predecessorId: string | null;
  /** OS em execução com pausa aberta: o tempo parado conta como espera. */
  paused?: boolean;
  /** OS de espera (chamado nº 10): começa sozinha quando o card entra na fase e termina quando ele sai, sem funcionário. */
  waiting?: boolean;
};
export type KanbanOrder = {
  status: 'a_produzir' | 'produzindo' | 'concluido' | 'suspenso' | 'encerrado';
  phaseId: string | null; quantity: number; lossTotal: number; steps: KanbanStep[];
  /** Tipo da OP e contagem das partes para o corte (chamado nº 9). Em OP sem partes, `total` é 0. */
  kind?: 'semanal' | 'corte';
  parts?: PartsCount;
};
/** Partes de uma OP. Abertas são as que ainda estão em "A produzir", em produção ou suspensas. */
export type PartsCount = { total: number; open: number; concluded: number };
export type KanbanTeam = { name: string; leaderId: string | null; memberIds: string[]; operationIds: string[] };
/** O usuário logado: administrador age como gestão; os demais agem pelo funcionário vinculado. */
export type KanbanActor = { isAdmin: boolean; workerId: string | null };

/** Até quantas OPs uma ação em grupo leva de uma vez (chamado nº 7). */
export const GROUP_LIMIT = 100;

export const DONE = 'concluido';
export const TODO = 'a_produzir';

const byPosition = (steps: readonly KanbanStep[]) => [...steps].sort((a, b) => a.position - b.position);

/** OP que ainda está no quadro: "A produzir" ou em produção. Encerrada, concluída ou suspensa não aceita ação de OS (chamado nº 9). */
const onBoard = (order: KanbanOrder) => order.status === 'a_produzir' || order.status === 'produzindo';
const OFF_BOARD = 'Esta OP não está mais no quadro.';
const WAITING_ENDS = 'A espera termina quando o card passa para a próxima fase.';

/** Coluna onde o card está: "a_produzir", o id da fase ou "concluido". */
export function columnOf(order: KanbanOrder): string {
  if (order.status === 'concluido') return DONE;
  return order.phaseId ?? TODO;
}

/** A OS da fase em que o card está (a primeira ainda não executada nessa fase). */
export function currentStep(order: KanbanOrder): KanbanStep | null {
  if (!order.phaseId) return null;
  const inPhase = byPosition(order.steps).filter(s => s.phaseId === order.phaseId);
  return inPhase.find(s => s.status !== 'executada') ?? inPhase.at(-1) ?? null;
}

/** OS de espera da fase (chamado nº 10): só vale com uma única OS da OP na fase; com mais de uma, a fase se comporta como as outras. */
export function waitStepOf(order: KanbanOrder, phaseId: string, phaseWaits: boolean): KanbanStep | undefined {
  if (!phaseWaits) return undefined;
  const inPhase = order.steps.filter(s => s.phaseId === phaseId);
  return inPhase.length === 1 && inPhase[0].status === 'aberto' ? inPhase[0] : undefined;
}

/** Próxima OS ainda não executada, na ordem do roteiro. */
export function nextPendingStep(order: KanbanOrder): KanbanStep | null {
  return byPosition(order.steps).find(s => s.status !== 'executada') ?? null;
}

/**
 * Para onde o card pode ir: a fase da próxima OS pendente, ou "concluido" quando todas terminaram.
 * Null quando a OS da fase atual ainda não terminou.
 */
export function nextColumn(order: KanbanOrder): string | null {
  if (order.status === 'concluido' || order.status === 'encerrado' || order.status === 'suspenso') return null;
  const current = currentStep(order);
  // A OS de espera não segura o card: ela termina quando o card sai da fase (chamado nº 10).
  if (current && current.status !== 'executada' && !current.waiting) return null;
  const next = byPosition(order.steps).find(s => s.status !== 'executada' && !(s.waiting && s.phaseId === order.phaseId));
  if (!next) return DONE;
  return next.phaseId === order.phaseId ? null : next.phaseId;
}

export const currentQuantity = (order: KanbanOrder) => Math.max(0, order.quantity - order.lossTotal);

const leadsOperation = (actor: KanbanActor, teams: readonly KanbanTeam[], operationId: string) =>
  actor.workerId !== null && teams.some(t => t.leaderId === actor.workerId && t.operationIds.includes(operationId));

/** O líder responde pelos membros das equipes que lidera, nas operações dessas equipes. */
const leadsWorker = (actor: KanbanActor, teams: readonly KanbanTeam[], operationId: string, workerId: string) =>
  actor.workerId !== null && teams.some(t => t.leaderId === actor.workerId && t.operationIds.includes(operationId) && t.memberIds.includes(workerId));

/**
 * Recusa de quem não lidera a fase (chamados nº 3 e 4): cita as equipes abertas com líder que cuidam da operação,
 * para o quadro dizer quem passa o card em vez de só esconder o botão.
 */
export function leaderOnlyMessage(teams: readonly KanbanTeam[], operationId: string | null): string {
  const names = operationId === null ? [] : [...new Set(teams
    .filter(t => t.leaderId !== null && t.operationIds.includes(operationId))
    .map(t => t.name))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (names.length === 0) return 'Nenhuma equipe com líder cuida desta fase. O administrador cadastra a equipe em Engenharia > Equipes.';
  if (names.length === 1) return `Só o líder da equipe ${names[0]} passa este card.`;
  return `Só o líder das equipes ${names.slice(0, -1).join(', ')} ou ${names.at(-1)} passa este card.`;
}

/** OP-mãe de corte: o pulmão de peças cortadas. Só as partes passam pelo Corte; a mãe não anda pelo quadro (chamado nº 9). */
export function isCorteMother(order: KanbanOrder): boolean {
  return order.kind === 'corte' && (order.parts?.total ?? 0) > 0;
}

/** A OP-mãe de corte conclui quando não sobra parte aberta e ao menos uma parte foi concluída (chamado nº 9). */
export function corteMotherCompletes(parts: PartsCount): boolean {
  return parts.total > 0 && parts.open === 0 && parts.concluded > 0;
}

export function moveError(order: KanbanOrder, target: string, actor: KanbanActor, teams: readonly KanbanTeam[]): string | null {
  if (isCorteMother(order)) return 'A OP-mãe de corte vai sozinha para Concluído quando as partes terminam.';
  const next = nextColumn(order);
  if (next === null) {
    const current = currentStep(order);
    return current && current.status !== 'executada' ? 'Finalize a OS desta fase antes de mover o card.' : 'Este card não pode ser movido.';
  }
  if (target !== next) return 'O card só pode ir para a próxima fase do roteiro.';
  if (actor.isAdmin) return null;
  // Saindo de uma fase, quem passa adiante é o líder dela; saindo de "A produzir", o líder da fase de destino.
  const reference = currentStep(order) ?? nextPendingStep(order);
  if (!reference || !leadsOperation(actor, teams, reference.operationId)) {
    return leaderOnlyMessage(teams, reference?.operationId ?? null);
  }
  return null;
}

/**
 * Pedido para pôr o card na coluna em que ele já está: clique repetido ou tela desatualizada (chamado nº 6).
 * 'repeat': é o mesmo movimento e não há o que gravar. 'taken': o card entrou na coluna com outra pessoa.
 * 'idle': o card está na coluna sem OS iniciada.
 */
export function repeatedMove(order: KanbanOrder, target: string, executorId: string | null): 'repeat' | 'taken' | 'idle' | null {
  if (columnOf(order) !== target) return null;
  if (executorId === null) return 'repeat';
  const started = byPosition(order.steps).find(s => s.phaseId === target && s.status !== 'aberto');
  if (!started) return 'idle';
  return started.workerId === executorId ? 'repeat' : 'taken';
}

/** Quem passa o card para `target`: o líder da fase de onde ele sai; saindo de "A produzir", o líder da fase de destino. */
function moveReference(order: KanbanOrder, target: string): KanbanStep | null {
  const steps = byPosition(order.steps);
  if (target === DONE) return steps.at(-1) ?? null;
  const first = steps.findIndex(s => s.phaseId === target);
  return first < 0 ? null : steps[Math.max(0, first - 1)];
}

/**
 * Mesmo no movimento repetido, só quem poderia ter feito o movimento recebe a resposta: o administrador ou o líder da
 * fase de origem. A checagem vem antes de olhar o crachá, para ninguém sondar crachás por aqui.
 */
export function repeatedMoveError(order: KanbanOrder, target: string, actor: KanbanActor, teams: readonly KanbanTeam[]): string | null {
  if (actor.isAdmin) return null;
  const reference = moveReference(order, target);
  return reference && leadsOperation(actor, teams, reference.operationId) ? null : leaderOnlyMessage(teams, reference?.operationId ?? null);
}

/**
 * Quem pode iniciar a OS. Com `byBadge`, o funcionário se identificou com o crachá no terminal do líder:
 * o crachá vale como a presença dele, então não importa de qual equipe é quem opera a tela.
 */
export function startError(order: KanbanOrder, stepId: string, workerId: string, workerOperationIds: readonly string[],
  workerActive: boolean, actor: KanbanActor, teams: readonly KanbanTeam[], byBadge = false): string | null {
  if (!onBoard(order)) return OFF_BOARD;
  const step = order.steps.find(s => s.id === stepId);
  if (!step) return 'OS não encontrada nesta OP.';
  if (order.phaseId !== step.phaseId) return 'Mova o card para a fase desta OS antes de iniciá-la.';
  if (step.status !== 'aberto') return 'Esta OS já foi iniciada.';
  const predecessor = step.predecessorId ? order.steps.find(s => s.id === step.predecessorId) : null;
  if (predecessor && predecessor.status !== 'executada') return 'A OS anterior ainda não foi executada.';
  if (!workerActive) return 'O funcionário está inativo.';
  if (!workerOperationIds.includes(step.operationId)) return 'Este funcionário não pode executar esta operação.';
  if (byBadge || actor.isAdmin || actor.workerId === workerId || leadsWorker(actor, teams, step.operationId, workerId)) return null;
  return 'Você só pode iniciar OS em seu nome ou de membros da equipe que lidera.';
}

export function finishError(order: KanbanOrder, stepId: string, actor: KanbanActor, teams: readonly KanbanTeam[],
  lossQuantity: number): string | null {
  if (!onBoard(order)) return OFF_BOARD;
  const step = order.steps.find(s => s.id === stepId);
  if (!step) return 'OS não encontrada nesta OP.';
  if (step.waiting) return WAITING_ENDS;
  if (step.status !== 'em_execucao') return 'Esta OS não está em execução.';
  if (lossQuantity < 0) return 'Perda inválida.';
  if (lossQuantity > currentQuantity(order)) return 'A perda não pode passar da quantidade atual da OP.';
  return holdsStep(actor, teams, step) ? null : 'Só quem iniciou a OS, ou o líder dele, pode finalizá-la.';
}

/**
 * Finalizar `stepId` executa a última OS que faltava no roteiro: a OP vai para Concluído na mesma gravação, sem o
 * líder passar o card (chamado nº 8). Quem pode finalizar continua decidido por `finishError`.
 * Só vale para OP que ainda está no quadro (`a_produzir` ou `produzindo`).
 */
export function finishCompletesOrder(order: KanbanOrder, stepId: string): boolean {
  if (!onBoard(order)) return false;
  return order.steps.some(s => s.id === stepId) && order.steps.every(s => s.id === stepId || s.status === 'executada');
}

/** A OS fica com quem a iniciou: age nela ele mesmo, o líder dele na operação ou o administrador. */
function holdsStep(actor: KanbanActor, teams: readonly KanbanTeam[], step: KanbanStep): boolean {
  // `workerId` nulo dos dois lados (usuário sem funcionário e OS vinda do iApp) não é a mesma pessoa.
  if (actor.isAdmin || (actor.workerId !== null && actor.workerId === step.workerId)
    || (step.workerId && leadsWorker(actor, teams, step.operationId, step.workerId))) return true;
  // OS vinda do iApp em execução: o iApp não diz quem a iniciou, então o líder da operação responde por ela.
  return !step.workerId && leadsOperation(actor, teams, step.operationId);
}

/** Pausar (`pause = true`) ou retomar a OS em execução: as mesmas pessoas que podem finalizá-la. */
export function pauseError(order: KanbanOrder, stepId: string, pause: boolean, actor: KanbanActor, teams: readonly KanbanTeam[]): string | null {
  if (!onBoard(order)) return OFF_BOARD;
  const step = order.steps.find(s => s.id === stepId);
  if (!step) return 'OS não encontrada nesta OP.';
  if (step.waiting) return WAITING_ENDS;
  if (step.status !== 'em_execucao') return 'Esta OS não está em execução.';
  if (pause && step.paused) return 'Esta OS já está pausada.';
  if (!pause && !step.paused) return 'Esta OS não está pausada.';
  return holdsStep(actor, teams, step) ? null : `Só quem iniciou a OS, ou o líder dele, pode ${pause ? 'pausá-la' : 'retomá-la'}.`;
}

/** Encerrar a OP: só o administrador, em qualquer coluna do quadro, mesmo com OS iniciada (chamado nº 9). */
export function closeError(order: KanbanOrder, actor: KanbanActor): string | null {
  if (!actor.isAdmin) return 'Só o administrador encerra OP.';
  if (!onBoard(order)) return 'Só dá para encerrar OP que está no quadro.';
  return null;
}

/** Marcar ou tirar a urgência: só o administrador, só em OP que ainda está no quadro. */
export function priorityError(order: KanbanOrder, actor: KanbanActor): string | null {
  if (!actor.isAdmin) return 'Só o administrador muda a urgência da OP.';
  if (order.status !== 'a_produzir' && order.status !== 'produzindo') return 'Só dá para mudar a urgência de OP que ainda está no quadro.';
  return null;
}

type QueueCard = { urgent: boolean; number: number; iappNumber?: string | null };
/** Número que aparece no card: o do iApp, quando a OP veio de lá; senão, o do BR Steel. */
const shownNumber = (card: QueueCard) => {
  const iapp = card.iappNumber ? Number(card.iappNumber) : NaN;
  return Number.isFinite(iapp) ? iapp : card.number;
};
/**
 * Ordem dos cards na coluna (chamado nº 2, de 17/11/2026): a de menor número no topo, em ordem crescente
 * do número mostrado no card. As OPs do iApp, mais antigas, vêm antes das geradas no BR Steel, que têm
 * numeração própria. Urgente fura a fila (reunião de 13/11/2026).
 */
export function queueOrder(a: QueueCard, b: QueueCard): number {
  return Number(b.urgent) - Number(a.urgent)
    || Number(!a.iappNumber) - Number(!b.iappNumber)
    || shownNumber(a) - shownNumber(b)
    || a.number - b.number;
}
