import { describe, expect, it } from 'vitest';
import { GROUP_LIMIT, groupActions, groupFinishToast, groupable, selectAll } from '@/app/producao/quadro/board-selection';
import type { Board, BoardCard, BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';

const allowed = (over: Partial<BoardCard['allowed']> = {}): BoardCard['allowed'] =>
  ({ moveTo: null, start: null, finishStepId: null, pauseStepId: null, resumeStepId: null, close: false, setUrgent: false, ...over });
const card = (id: string, column: string, over: Partial<BoardCard> = {}): BoardCard =>
  ({ id, column, parentNumber: 7, allowed: allowed(), ...over }) as BoardCard;
const board = (cards: BoardCard[]): Board => ({
  columns: [
    { key: 'a_produzir', name: 'A produzir', asksBadge: false }, { key: 'corte', name: 'Corte', asksBadge: true },
    { key: 'check', name: 'Check Q/Q Corte', asksBadge: false }, { key: 'dobra', name: 'Dobra', asksBadge: true },
    { key: 'concluido', name: 'Concluído', asksBadge: false },
  ],
  cards, lossReasons: [], actorWorker: null,
});

describe('caixa de seleção nos cards de parte (chamado nº 7)', () => {
  it('parte que passa para coluna com crachá ou que pode ser finalizada tem caixa; as outras não', () => {
    const b = board([]);
    expect(groupable(b, card('p1', 'a_produzir', { allowed: allowed({ moveTo: 'corte' }) }))).toBe(true);
    expect(groupable(b, card('p2', 'corte', { allowed: allowed({ finishStepId: 's2' }) }))).toBe(true);
    expect(groupable(b, card('p3', 'a_produzir', { allowed: allowed({ moveTo: 'check' }) }))).toBe(false);
    expect(groupable(b, card('p4', 'a_produzir', { parentNumber: null, allowed: allowed({ moveTo: 'corte' }) }))).toBe(false);
    expect(groupable(b, card('p5', 'a_produzir'))).toBe(false);
  });
});

describe('botões da barra de seleção (chamado nº 7)', () => {
  it('mesma coluna de destino com crachá: botão de passar', () => {
    const b = board([card('p1', 'a_produzir', { allowed: allowed({ moveTo: 'corte' }) }), card('p2', 'a_produzir', { allowed: allowed({ moveTo: 'corte' }) })]);
    expect(groupActions(b, 'a_produzir', ['p1', 'p2'])).toEqual({ selected: ['p1', 'p2'], moveTo: 'corte', finish: false });
  });

  it('destinos diferentes: sem botão de passar', () => {
    const b = board([card('p1', 'a_produzir', { allowed: allowed({ moveTo: 'corte' }) }), card('p2', 'a_produzir', { allowed: allowed({ moveTo: 'dobra' }) })]);
    expect(groupActions(b, 'a_produzir', ['p1', 'p2']).moveTo).toBeNull();
  });

  it('todas podem ser finalizadas: botão de finalizar; uma sem finalizar tira o botão', () => {
    const f1 = card('f1', 'corte', { allowed: allowed({ finishStepId: 's1' }) });
    const f2 = card('f2', 'corte', { allowed: allowed({ finishStepId: 's2' }) });
    const f3 = card('f3', 'corte', { allowed: allowed({ moveTo: 'dobra' }) });
    expect(groupActions(board([f1, f2]), 'corte', ['f1', 'f2'])).toEqual({ selected: ['f1', 'f2'], moveTo: null, finish: true });
    expect(groupActions(board([f1, f3]), 'corte', ['f1', 'f3']).finish).toBe(false);
  });

  it('marcados que saíram da coluna, sumiram do quadro ou perderam a ação ficam de fora', () => {
    const b = board([
      card('p1', 'a_produzir', { allowed: allowed({ moveTo: 'corte' }) }),
      card('p2', 'corte', { allowed: allowed({ finishStepId: 's2' }) }),
      card('p3', 'a_produzir'),
    ]);
    expect(groupActions(b, 'a_produzir', ['p1', 'p2', 'p3', 'sumiu']).selected).toEqual(['p1']);
    expect(groupActions(b, 'a_produzir', ['sumiu'])).toEqual({ selected: [], moveTo: null, finish: false });
  });

  it('selecionar todas marca só os cards da coluna com caixa, até o limite de uma ação', () => {
    const many = Array.from({ length: 120 }, (_, i) => card(`p${i}`, 'a_produzir', { allowed: allowed({ moveTo: 'corte' }) }));
    const b = board([...many, card('outra', 'corte', { allowed: allowed({ finishStepId: 's' }) }), card('sem-acao', 'a_produzir')]);
    const all = selectAll(b, 'a_produzir');
    expect(all).toHaveLength(GROUP_LIMIT);
    expect(all).not.toContain('outra');
    expect(all).not.toContain('sem-acao');
  });
});

describe('aviso da finalização em grupo (chamado nº 7)', () => {
  it('conta as partes concluídas, inclusive as que saíram da lista de Concluído do quadro', () => {
    const snapshot: BoardSnapshot = { board: board([card('f1', 'concluido'), card('f2', 'corte')]), asOf: '2026-12-10T12:00:00.000Z' };
    expect(groupFinishToast(snapshot, ['f1', 'f2', 'f3'])).toBe('3 OS finalizadas e 2 partes concluídas.');
  });
});
