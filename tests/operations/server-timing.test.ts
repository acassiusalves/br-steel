import { describe, expect, it } from 'vitest';
import { createServerTimer } from '@/server/operations/server-timing';
import { operationJson } from '@/server/operations/http';
import { OperationError } from '@/server/operations/common';

describe('Server-Timing (chamado nº 6)', () => {
  it('mede cada etapa e o total, em milissegundos', async () => {
    let clock = 0;
    const timer = createServerTimer(() => clock);
    clock = 5;
    await timer.measure('auth', async () => { clock = 25; });
    await timer.measure('op', async () => { clock = 125; });
    expect(timer.header()).toBe('auth;dur=20.0, op;dur=100.0, total;dur=125.0');
  });

  it('registra a etapa mesmo quando ela falha', async () => {
    let clock = 0;
    const timer = createServerTimer(() => clock);
    await expect(timer.measure('op', async () => { clock = 7; throw new Error('falhou'); })).rejects.toThrow('falhou');
    expect(timer.header()).toBe('op;dur=7.0, total;dur=7.0');
  });

  it('a resposta da operação leva o cabeçalho no sucesso e no erro, e só quando há cronômetro', async () => {
    const ok = await operationJson(async () => ({ data: 1 }), createServerTimer(() => 0));
    expect(ok.headers.get('server-timing')).toBe('total;dur=0.0');
    const recusada = await operationJson(async () => { throw new OperationError('INVALID_INPUT', 'Recusado.'); }, createServerTimer(() => 0));
    expect(recusada.status).toBe(400);
    expect(recusada.headers.get('server-timing')).toBe('total;dur=0.0');
    expect((await operationJson(async () => ({ data: 1 }))).headers.get('server-timing')).toBeNull();
  });
});
