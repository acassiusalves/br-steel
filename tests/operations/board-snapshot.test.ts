import { describe, expect, it } from 'vitest';
import { newerSnapshot } from '@/app/producao/quadro/board-snapshot';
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
