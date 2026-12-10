import { describe, expect, it } from 'vitest';
import { finishToast, newerSnapshot } from '@/app/producao/quadro/board-snapshot';
import type { BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';

const snap = (asOf: string): BoardSnapshot => ({ board: { columns: [], cards: [], lossReasons: [], actorWorker: null }, asOf });

describe('quadro mais recente (chamado nº 6)', () => {
  it('uma leitura que começou antes da gravação não desfaz o quadro que a gravação devolveu', () => {
    const gravacao = snap('2026-12-07T12:58:36.000Z');
    const leituraAntiga = snap('2026-12-07T12:58:35.000Z');
    expect(newerSnapshot(gravacao, leituraAntiga)).toBe(gravacao);
    expect(newerSnapshot(leituraAntiga, gravacao)).toBe(gravacao);
  });

  it('aceita a primeira leitura e, no empate, fica com a que chegou por último', () => {
    const a = snap('2026-12-07T12:58:36.000Z');
    const b = snap('2026-12-07T12:58:36.000Z');
    expect(newerSnapshot(null, a)).toBe(a);
    expect(newerSnapshot(a, b)).toBe(b);
  });
});

describe('aviso da finalização (chamado nº 8)', () => {
  const snapWith = (cards: { id: string; column: string }[]): BoardSnapshot =>
    ({ board: { columns: [], cards: cards as BoardSnapshot['board']['cards'], lossReasons: [], actorWorker: null }, asOf: '2026-12-10T12:00:00.000Z' });

  it('avisa quando a OP foi junto para Concluído', () => {
    expect(finishToast(snapWith([{ id: 'op-1', column: 'concluido' }]), 'op-1', 'fase-dobra')).toBe('OS finalizada e OP concluída.');
  });

  it('mantém o aviso de hoje quando a OP continua no quadro ou não veio no quadro', () => {
    expect(finishToast(snapWith([{ id: 'op-1', column: 'fase-dobra' }]), 'op-1', 'fase-dobra')).toBe('OS finalizada.');
    expect(finishToast(snapWith([]), 'op-1', 'fase-dobra')).toBe('OS finalizada.');
  });

  it('não anuncia conclusão de OP que já estava em Concluído', () => {
    expect(finishToast(snapWith([{ id: 'op-1', column: 'concluido' }]), 'op-1', 'concluido')).toBe('OS finalizada.');
  });
});
