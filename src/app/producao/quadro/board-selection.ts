import { DONE } from '@/lib/pcp/kanban-rules';
import type { Board, BoardCard, BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';

/** Até quantas OPs uma ação em grupo leva de uma vez; o servidor recusa acima disso (chamado nº 7). */
export const GROUP_LIMIT = 100;

/** Botões da barra de seleção de uma coluna (chamado nº 7). */
export type GroupActions = { selected: string[]; moveTo: string | null; finish: boolean };

const asksBadge = (board: Board, key: string | null) => key !== null && Boolean(board.columns.find(c => c.key === key)?.asksBadge);

/** Card com caixa de seleção (chamado nº 7): parte de OP que pode passar para uma coluna com crachá ou ter a OS finalizada. */
export function groupable(board: Board, card: BoardCard): boolean {
  return card.parentNumber !== null && (asksBadge(board, card.allowed.moveTo) || card.allowed.finishStepId !== null);
}

/** O que a barra da coluna oferece para os cards marcados. Marcados que saíram da coluna ou perderam a ação ficam de fora. */
export function groupActions(board: Board, column: string, selectedIds: readonly string[]): GroupActions {
  const cards = board.cards.filter(c => c.column === column && selectedIds.includes(c.id) && groupable(board, c));
  const target = cards[0]?.allowed.moveTo ?? null;
  return {
    selected: cards.map(c => c.id),
    moveTo: target !== null && asksBadge(board, target) && cards.every(c => c.allowed.moveTo === target) ? target : null,
    finish: cards.length > 0 && cards.every(c => c.allowed.finishStepId !== null),
  };
}

/** "Selecionar todas": os cards da coluna com caixa de seleção, até o limite de uma ação. */
export function selectAll(board: Board, column: string): string[] {
  return board.cards.filter(c => c.column === column && groupable(board, c)).slice(0, GROUP_LIMIT).map(c => c.id);
}

/**
 * Aviso da finalização em grupo. A OP que não aparece mais no quadro também foi para Concluído: a coluna mostra só as
 * 50 mais recentes (chamado nº 8).
 */
export function groupFinishToast(snapshot: BoardSnapshot, ids: readonly string[]): string {
  const concluded = ids.filter(id => {
    const card = snapshot.board.cards.find(c => c.id === id);
    return !card || card.column === DONE;
  }).length;
  return `${ids.length} OS finalizadas e ${concluded} partes concluídas.`;
}
