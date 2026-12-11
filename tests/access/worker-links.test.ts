import { describe, expect, it } from 'vitest';
import { workerLinks } from '@/app/configuracoes/worker-links';
import type { WorkTeam, Worker } from '@/server/persistence/pcp-engineering-contract';

const worker = (id: string, userId: string | null, active = true): Worker =>
  ({ id, name: `Funcionário ${id}`, badge: id.toUpperCase(), kind: 'Kanban', active, userId, operationIds: [] });
const team = (name: string, leaderId: string | null, status: WorkTeam['status'] = 'aberto'): WorkTeam =>
  ({ id: `t-${name}`, name, status, shift: 'integral', leaderId, operationIds: [], members: [] });

describe('vínculo do usuário com o funcionário (chamados nº 3 e 4)', () => {
  it('liga o usuário ao funcionário e lista as equipes abertas que ele lidera, em ordem alfabética', () => {
    const links = workerLinks({
      workers: [worker('w1', 'u1'), worker('w2', null)],
      teams: [team('Dobra', 'w1'), team('Corte', 'w1'), team('Solda', 'w1', 'inativo'), team('Polimento', 'w2')],
    });
    expect(links.get('u1')).toEqual({ workerName: 'Funcionário w1', active: true, leads: ['Corte', 'Dobra'] });
    expect(links.size).toBe(1);
  });
  it('funcionário inativo aparece sem equipes, porque o quadro não o usa', () => {
    const links = workerLinks({ workers: [worker('w1', 'u1', false)], teams: [team('Corte', 'w1')] });
    expect(links.get('u1')).toEqual({ workerName: 'Funcionário w1', active: false, leads: [] });
  });
  it('usuário sem vínculo não aparece', () => {
    expect(workerLinks({ workers: [], teams: [] }).get('u1')).toBeUndefined();
  });
});
