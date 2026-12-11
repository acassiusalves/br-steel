import type { EngineeringSnapshot } from '@/server/persistence/pcp-engineering-contract';

/** Vínculo do login com o funcionário, como o Kanban de OPs o enxerga (chamados nº 3 e 4). */
export type WorkerLink = { workerName: string; active: boolean; leads: string[] };

/**
 * Por id de usuário: o funcionário vinculado e as equipes abertas que ele lidera, em ordem alfabética. Funcionário
 * inativo aparece sem equipes, porque o quadro não usa funcionário inativo.
 */
export function workerLinks(snapshot: Pick<EngineeringSnapshot, 'teams' | 'workers'>): Map<string, WorkerLink> {
  const links = new Map<string, WorkerLink>();
  for (const worker of snapshot.workers) {
    if (!worker.userId) continue;
    const leads = worker.active
      ? snapshot.teams.filter(t => t.status === 'aberto' && t.leaderId === worker.id).map(t => t.name)
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
      : [];
    links.set(worker.userId, { workerName: worker.name, active: worker.active, leads });
  }
  return links;
}
