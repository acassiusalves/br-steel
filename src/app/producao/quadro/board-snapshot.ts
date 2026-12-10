import type { BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';

/**
 * Leitura e gravação podem chegar fora de ordem. Fica o quadro lido por último no banco, para o card não voltar a
 * mostrar o botão antigo depois de passar de fase (chamado nº 6). No empate, vale o que chegou por último.
 */
export function newerSnapshot(current: BoardSnapshot | null, next: BoardSnapshot): BoardSnapshot {
  return current && Date.parse(current.asOf) > Date.parse(next.asOf) ? current : next;
}
