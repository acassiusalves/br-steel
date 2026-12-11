import { describe, expect, it } from 'vitest';
import {
  closeError, columnOf, corteMotherCompletes, currentQuantity, finishCompletesOrder, finishError, isCorteMother, leaderOnlyMessage, moveError, nextColumn, pauseError, priorityError, queueOrder, repeatedMove, repeatedMoveError, startError, waitStepOf, type KanbanOrder, type KanbanStep, type KanbanTeam,
} from '@/lib/pcp/kanban-rules';

// Roteiro do ralo: Check Corte → Dobrar → Check Dobra, cada operação na sua fase.
const step = (id: string, phaseId: string, position: number, status: KanbanStep['status'] = 'aberto', workerId: string | null = null): KanbanStep =>
  ({ id, operationId: `op-${id}`, phaseId, position, status, workerId, predecessorId: position > 0 ? ['s1', 's2', 's3'][position - 1] : null });
const order = (over: Partial<KanbanOrder> = {}, steps?: KanbanStep[]): KanbanOrder => ({
  status: 'a_produzir', phaseId: null, quantity: 20, lossTotal: 0,
  steps: steps ?? [step('s1', 'F-check-corte', 0), step('s2', 'F-dobra', 1), step('s3', 'F-check-dobra', 2)], ...over,
});
// Equipe Dobra: líder conferente com dois dobradores; o conferente também lidera os checks.
const teams: KanbanTeam[] = [
  { name: 'Dobra', leaderId: 'lider', memberIds: ['lider', 'dobrador1', 'dobrador2'], operationIds: ['op-s2'] },
  { name: 'Conferência', leaderId: 'lider', memberIds: ['lider'], operationIds: ['op-s1', 'op-s3'] },
];
const lider = { isAdmin: false, workerId: 'lider' };
const dobrador = { isAdmin: false, workerId: 'dobrador1' };
const admin = { isAdmin: true, workerId: null };

describe('movimento do card', () => {
  it('sai de "A produzir" para a fase da primeira OS, só pelo líder dela', () => {
    const o = order();
    expect(columnOf(o)).toBe('a_produzir');
    expect(nextColumn(o)).toBe('F-check-corte');
    expect(moveError(o, 'F-check-corte', lider, teams)).toBeNull();
    expect(moveError(o, 'F-check-corte', dobrador, teams)).toMatch(/líder/);
    expect(moveError(o, 'F-dobra', lider, teams)).toMatch(/próxima fase/);
  });
  it('não avança enquanto a OS da fase não terminou, e avança até Concluído', () => {
    const emExecucao = order({ status: 'produzindo', phaseId: 'F-dobra' }, [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(nextColumn(emExecucao)).toBeNull();
    expect(moveError(emExecucao, 'F-check-dobra', lider, teams)).toMatch(/Finalize/);
    const dobrada = order({ status: 'produzindo', phaseId: 'F-dobra' }, [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'executada', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(moveError(dobrada, 'F-check-dobra', dobrador, teams)).toMatch(/líder/);
    expect(moveError(dobrada, 'F-check-dobra', lider, teams)).toBeNull();
    const fim = order({ status: 'produzindo', phaseId: 'F-check-dobra' }, [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'executada', 'dobrador1'), step('s3', 'F-check-dobra', 2, 'executada', 'lider')]);
    expect(nextColumn(fim)).toBe('concluido');
    expect(moveError(fim, 'concluido', admin, teams)).toBeNull();
    expect(nextColumn({ ...fim, status: 'concluido' })).toBeNull();
  });
});

describe('iniciar e finalizar OS', () => {
  const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' }, [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1), step('s3', 'F-check-dobra', 2)]);
  it('o líder inicia em nome de um membro; o membro só em nome próprio; precisa da permissão da operação', () => {
    expect(startError(naDobra, 's2', 'dobrador2', ['op-s2'], true, lider, teams)).toBeNull();
    expect(startError(naDobra, 's2', 'dobrador1', ['op-s2'], true, dobrador, teams)).toBeNull();
    expect(startError(naDobra, 's2', 'dobrador2', ['op-s2'], true, dobrador, teams)).toMatch(/seu nome/);
    expect(startError(naDobra, 's2', 'dobrador1', ['op-s9'], true, lider, teams)).toMatch(/não pode executar/);
    expect(startError(naDobra, 's2', 'dobrador1', ['op-s2'], false, lider, teams)).toMatch(/inativo/);
    expect(startError(naDobra, 's3', 'lider', ['op-s3'], true, lider, teams)).toMatch(/Mova o card/);
  });
  it('só quem iniciou (ou o líder dele) finaliza, e a perda não passa da quantidade atual', () => {
    const iniciada = order({ status: 'produzindo', phaseId: 'F-dobra', lossTotal: 1 }, [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(finishError(iniciada, 's2', dobrador, teams, 0)).toBeNull();
    expect(finishError(iniciada, 's2', lider, teams, 1)).toBeNull();
    expect(finishError(iniciada, 's2', { isAdmin: false, workerId: 'dobrador2' }, teams, 0)).toMatch(/Só quem iniciou/);
    expect(finishError(iniciada, 's2', dobrador, teams, 20)).toMatch(/quantidade atual/);
    expect(currentQuantity(iniciada)).toBe(19);
    expect(finishError(naDobra, 's2', lider, teams, 0)).toMatch(/não está em execução/);
  });  it('OS vinda do iApp em execução, sem funcionário: o líder da operação finaliza, o membro não', () => {
    const doIapp = order({ status: 'produzindo', phaseId: 'F-dobra' }, [step('s1', 'F-check-corte', 0, 'executada'), step('s2', 'F-dobra', 1, 'em_execucao'), step('s3', 'F-check-dobra', 2)]);
    expect(finishError(doIapp, 's2', lider, teams, 0)).toBeNull();
    expect(finishError(doIapp, 's2', admin, teams, 0)).toBeNull();
    expect(finishError(doIapp, 's2', dobrador, teams, 0)).toMatch(/Só quem iniciou/);
    // Usuário sem funcionário vinculado não "coincide" com a OS sem funcionário.
    expect(finishError(doIapp, 's2', { isAdmin: false, workerId: null }, teams, 0)).toMatch(/Só quem iniciou/);
  });
});

describe('crachá ao passar o card para a operação', () => {
  const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' }, [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1), step('s3', 'F-check-dobra', 2)]);
  // O conferente do corte opera a tela, mas não lidera quem dobra: sem o crachá, não iniciaria em nome dele.
  const conferente = { isAdmin: false, workerId: 'conferente' };
  it('o crachá vale como a presença de quem executa, mas a permissão da operação continua valendo', () => {
    expect(startError(naDobra, 's2', 'dobrador2', ['op-s2'], true, conferente, teams)).toMatch(/seu nome/);
    expect(startError(naDobra, 's2', 'dobrador2', ['op-s2'], true, conferente, teams, true)).toBeNull();
    expect(startError(naDobra, 's2', 'dobrador2', ['op-s9'], true, conferente, teams, true)).toMatch(/não pode executar/);
    expect(startError(naDobra, 's2', 'dobrador2', ['op-s2'], false, conferente, teams, true)).toMatch(/inativo/);
  });
});

describe('pausa da OS', () => {
  const emExecucao = (paused: boolean) => order({ status: 'produzindo', phaseId: 'F-dobra' }, [
    step('s1', 'F-check-corte', 0, 'executada', 'lider'), { ...step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), paused }, step('s3', 'F-check-dobra', 2)]);
  it('pausa e retoma quem pode finalizar; não pausa duas vezes nem retoma o que não está pausado', () => {
    expect(pauseError(emExecucao(false), 's2', true, dobrador, teams)).toBeNull();
    expect(pauseError(emExecucao(false), 's2', true, lider, teams)).toBeNull();
    expect(pauseError(emExecucao(false), 's2', true, { isAdmin: false, workerId: 'dobrador2' }, teams)).toMatch(/pausá-la/);
    expect(pauseError(emExecucao(true), 's2', true, lider, teams)).toMatch(/já está pausada/);
    expect(pauseError(emExecucao(false), 's2', false, lider, teams)).toMatch(/não está pausada/);
    expect(pauseError(emExecucao(true), 's2', false, dobrador, teams)).toBeNull();
    expect(pauseError(emExecucao(true), 's3', true, lider, teams)).toMatch(/não está em execução/);
  });
  it('a OS pausada ainda pode ser finalizada', () => {
    expect(finishError(emExecucao(true), 's2', lider, teams, 0)).toBeNull();
  });
});

describe('encerrar OP (chamado nº 9)', () => {
  it('só o administrador, em qualquer coluna do quadro, mesmo com OS iniciada', () => {
    expect(closeError(order(), admin)).toBeNull();
    expect(closeError(order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]), admin)).toBeNull();
    expect(closeError(order(), lider)).toMatch(/administrador/);
    expect(closeError(order({ status: 'concluido', phaseId: null }), admin)).toMatch(/no quadro/);
    expect(closeError(order({ status: 'encerrado' }), admin)).toMatch(/no quadro/);
  });

  it('OS de OP que saiu do quadro não inicia, não finaliza e não pausa', () => {
    const steps = [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)];
    for (const status of ['encerrado', 'concluido', 'suspenso'] as const) {
      const fora = order({ status, phaseId: 'F-dobra' }, steps);
      expect(startError(fora, 's3', 'lider', ['op-s3'], true, admin, teams)).toMatch(/não está mais no quadro/);
      expect(finishError(fora, 's2', admin, teams, 0)).toMatch(/não está mais no quadro/);
      expect(pauseError(fora, 's2', true, admin, teams)).toMatch(/não está mais no quadro/);
    }
  });
});

describe('OP-mãe de corte (chamado nº 9)', () => {
  const mae = (parts: { total: number; open: number; concluded: number }) => order({ kind: 'corte', parts });
  it('reconhece só a OP de corte que tem partes', () => {
    expect(isCorteMother(mae({ total: 3, open: 1, concluded: 2 }))).toBe(true);
    expect(isCorteMother(order({ kind: 'corte', parts: { total: 0, open: 0, concluded: 0 } }))).toBe(false);
    expect(isCorteMother(order({ kind: 'semanal', parts: { total: 2, open: 2, concluded: 0 } }))).toBe(false);
    expect(isCorteMother(order())).toBe(false);
  });
  it('conclui sem parte aberta e com ao menos uma parte concluída', () => {
    expect(corteMotherCompletes({ total: 3, open: 0, concluded: 2 })).toBe(true);
    expect(corteMotherCompletes({ total: 3, open: 1, concluded: 2 })).toBe(false);
    expect(corteMotherCompletes({ total: 2, open: 0, concluded: 0 })).toBe(false);
    expect(corteMotherCompletes({ total: 0, open: 0, concluded: 0 })).toBe(false);
  });
  it('ninguém passa a OP-mãe de corte para a próxima coluna', () => {
    expect(moveError(mae({ total: 2, open: 1, concluded: 1 }), 'F-check-corte', admin, teams)).toMatch(/OP-mãe de corte/);
    expect(moveError(mae({ total: 2, open: 1, concluded: 1 }), 'F-check-corte', lider, teams)).toMatch(/OP-mãe de corte/);
  });
});

describe('urgência', () => {
  it('só o administrador muda, e só em OP que ainda está no quadro', () => {
    expect(priorityError(order(), admin)).toBeNull();
    expect(priorityError(order({ status: 'produzindo', phaseId: 'F-dobra' }), admin)).toBeNull();
    expect(priorityError(order(), lider)).toMatch(/administrador/);
    expect(priorityError(order({ status: 'concluido' }), admin)).toMatch(/quadro/);
    expect(priorityError(order({ status: 'encerrado' }), admin)).toMatch(/quadro/);
  });
  it('urgente mais nova passa na frente da normal mais antiga; no empate vale o número', () => {
    const cards = [{ number: 10, urgent: false }, { number: 30, urgent: true }, { number: 5, urgent: false }, { number: 20, urgent: true }];
    expect([...cards].sort(queueOrder).map(c => c.number)).toEqual([20, 30, 5, 10]);
  });
  it('ordem crescente pelo número mostrado no card: OPs do iApp (importadas de trás para frente) antes das do BR Steel (chamado nº 2)', () => {
    const cards = [
      { number: 3, iappNumber: '0009658', urgent: false }, { number: 1, iappNumber: '0009660', urgent: false },
      { number: 2, iappNumber: '0009659', urgent: false }, { number: 54, iappNumber: null, urgent: false },
      { number: 55, iappNumber: null, urgent: false }, { number: 60, iappNumber: null, urgent: true },
    ];
    expect([...cards].sort(queueOrder).map(c => c.iappNumber ?? String(c.number))).toEqual(['60', '0009658', '0009659', '0009660', '54', '55']);
  });
});

describe('movimento repetido (chamado nº 6)', () => {
  it('reconhece o card que já está na coluna pedida e quem executa a OS iniciada nela', () => {
    expect(repeatedMove(order(), 'F-check-corte', null)).toBeNull();
    expect(repeatedMove(order({ status: 'produzindo', phaseId: 'F-check-corte' }), 'F-check-corte', null)).toBe('repeat');
    const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(repeatedMove(naDobra, 'F-dobra', 'dobrador1')).toBe('repeat');
    expect(repeatedMove(naDobra, 'F-dobra', 'dobrador2')).toBe('taken');
    expect(repeatedMove({ ...naDobra, status: 'concluido', phaseId: null }, 'concluido', null)).toBe('repeat');
  });
  it('no movimento repetido para Concluído, responde o líder da última OS do roteiro', () => {
    const concluida = order({ status: 'concluido', phaseId: null },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'executada', 'dobrador1'), step('s3', 'F-check-dobra', 2, 'executada', 'lider')]);
    expect(repeatedMoveError(concluida, 'concluido', lider, teams)).toBeNull();
    expect(repeatedMoveError(concluida, 'concluido', dobrador, teams)).toMatch(/líder/);
  });
  it('só o administrador ou o líder da fase de origem recebe a resposta do movimento repetido', () => {
    const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(repeatedMoveError(naDobra, 'F-dobra', lider, teams)).toBeNull();
    expect(repeatedMoveError(naDobra, 'F-dobra', admin, teams)).toBeNull();
    expect(repeatedMoveError(naDobra, 'F-dobra', dobrador, teams)).toMatch(/líder/);
    const naCheck = order({ status: 'produzindo', phaseId: 'F-check-corte' });
    expect(repeatedMoveError(naCheck, 'F-check-corte', lider, teams)).toBeNull();
    expect(repeatedMoveError(naCheck, 'F-check-corte', dobrador, teams)).toMatch(/líder/);
  });
  it('card na coluna sem OS iniciada não é repetição', () => {
    const parado = order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1), step('s3', 'F-check-dobra', 2)]);
    expect(repeatedMove(parado, 'F-dobra', 'dobrador1')).toBe('idle');
  });
});

describe('conclusão automática (chamado nº 8)', () => {
  it('a OP conclui quando a OS finalizada é a última que faltava no roteiro', () => {
    const naUltima = order({ status: 'produzindo', phaseId: 'F-check-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'executada', 'dobrador1'), step('s3', 'F-check-dobra', 2, 'em_execucao', 'lider')]);
    expect(finishCompletesOrder(naUltima, 's3')).toBe(true);
    // Parte de OP: uma OS só, no Corte.
    const parte = order({ status: 'produzindo', phaseId: 'F-corte' }, [step('c1', 'F-corte', 0, 'em_execucao', 'cortador')]);
    expect(finishCompletesOrder(parte, 'c1')).toBe(true);
  });

  it('não conclui OP que já saiu do quadro (concluída pelo iApp ou suspensa)', () => {
    const steps = [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'executada', 'dobrador1'), step('s3', 'F-check-dobra', 2, 'em_execucao', null)];
    expect(finishCompletesOrder(order({ status: 'concluido', phaseId: null }, steps), 's3')).toBe(false);
    expect(finishCompletesOrder(order({ status: 'suspenso', phaseId: 'F-check-dobra' }, steps), 's3')).toBe(false);
  });

  it('não conclui enquanto resta OS aberta ou em execução, mesmo em outra fase', () => {
    const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(finishCompletesOrder(naDobra, 's2')).toBe(false);
    expect(finishCompletesOrder(naDobra, 'nao-existe')).toBe(false);
  });
});

describe('coluna de espera (chamado nº 10)', () => {
  const espera = (): KanbanStep => ({ ...step('s1', 'F-check-corte', 0, 'em_execucao'), waiting: true });
  it('a OS de espera em execução não segura o card, que segue para a próxima fase', () => {
    const naEspera = order({ status: 'produzindo', phaseId: 'F-check-corte' }, [espera(), step('s2', 'F-dobra', 1), step('s3', 'F-check-dobra', 2)]);
    expect(nextColumn(naEspera)).toBe('F-dobra');
    expect(moveError(naEspera, 'F-dobra', lider, teams)).toBeNull();
    expect(nextColumn(order({ status: 'produzindo', phaseId: 'F-check-corte' }, [espera()]))).toBe('concluido');
  });
  it('OS comum em execução continua segurando o card', () => {
    const comum = order({ status: 'produzindo', phaseId: 'F-check-corte' }, [step('s1', 'F-check-corte', 0, 'em_execucao', 'lider'), step('s2', 'F-dobra', 1)]);
    expect(nextColumn(comum)).toBeNull();
  });
  it('a OS de espera não se finaliza nem se pausa à mão', () => {
    const naEspera = order({ status: 'produzindo', phaseId: 'F-check-corte' }, [espera(), step('s2', 'F-dobra', 1)]);
    expect(finishError(naEspera, 's1', admin, teams, 0)).toMatch(/espera termina/);
    expect(pauseError(naEspera, 's1', true, admin, teams)).toMatch(/espera termina/);
  });
  it('waitStepOf devolve a única OS aberta da fase de espera', () => {
    const o = order({ status: 'a_produzir', phaseId: null }, [step('s1', 'F-check-corte', 0), step('s2', 'F-dobra', 1)]);
    expect(waitStepOf(o, 'F-check-corte', true)?.id).toBe('s1');
  });
  it('waitStepOf não vale com duas OS da OP na fase: ela se comporta como as outras', () => {
    const o = order({ status: 'a_produzir', phaseId: null }, [step('s1', 'F-check-corte', 0), step('s2', 'F-check-corte', 1)]);
    expect(waitStepOf(o, 'F-check-corte', true)).toBeUndefined();
  });
  it('waitStepOf não vale em fase sem waits nem com a OS já executada', () => {
    const aberta = order({ status: 'a_produzir', phaseId: null }, [step('s1', 'F-check-corte', 0)]);
    expect(waitStepOf(aberta, 'F-check-corte', false)).toBeUndefined();
    const feita = order({ status: 'produzindo', phaseId: 'F-check-corte' }, [step('s1', 'F-check-corte', 0, 'executada', 'lider')]);
    expect(waitStepOf(feita, 'F-check-corte', true)).toBeUndefined();
  });
});

describe('frase de quem não lidera a fase (chamados nº 3 e 4)', () => {
  it('cita a equipe que passa o card', () => {
    expect(moveError(order(), 'F-check-corte', dobrador, teams)).toBe('Só o líder da equipe Conferência passa este card.');
  });
  it('cita as equipes em ordem alfabética quando há mais de uma', () => {
    const duas: KanbanTeam[] = [...teams, { name: 'Acabamento', leaderId: 'outro', memberIds: ['outro'], operationIds: ['op-s1'] }];
    expect(moveError(order(), 'F-check-corte', dobrador, duas)).toBe('Só o líder das equipes Acabamento ou Conferência passa este card.');
    const tres: KanbanTeam[] = [...duas, { name: 'Brunimento', leaderId: 'outro', memberIds: ['outro'], operationIds: ['op-s1'] }];
    expect(leaderOnlyMessage(tres, 'op-s1')).toBe('Só o líder das equipes Acabamento, Brunimento ou Conferência passa este card.');
  });
  it('não repete o nome de duas equipes iguais e ignora equipe sem líder', () => {
    const repetida: KanbanTeam[] = [
      { name: 'Conferência', leaderId: 'lider', memberIds: [], operationIds: ['op-s1'] },
      { name: 'Conferência', leaderId: 'outro', memberIds: [], operationIds: ['op-s1'] },
      { name: 'Sem líder', leaderId: null, memberIds: [], operationIds: ['op-s1'] },
    ];
    expect(leaderOnlyMessage(repetida, 'op-s1')).toBe('Só o líder da equipe Conferência passa este card.');
  });
  it('avisa quando nenhuma equipe com líder cuida da fase', () => {
    const semLider: KanbanTeam[] = [{ name: 'Conferência', leaderId: null, memberIds: [], operationIds: ['op-s1'] }];
    expect(moveError(order(), 'F-check-corte', dobrador, semLider))
      .toBe('Nenhuma equipe com líder cuida desta fase. O administrador cadastra a equipe em Engenharia > Equipes.');
    expect(leaderOnlyMessage(teams, null))
      .toBe('Nenhuma equipe com líder cuida desta fase. O administrador cadastra a equipe em Engenharia > Equipes.');
  });
  it('o movimento repetido recusa com a mesma frase', () => {
    const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(repeatedMoveError(naDobra, 'F-dobra', dobrador, teams)).toBe('Só o líder da equipe Conferência passa este card.');
  });
});
