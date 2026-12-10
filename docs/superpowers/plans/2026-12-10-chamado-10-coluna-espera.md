# Chamado nº 10: Check Q/Q Corte como coluna de espera — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou
> superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para
> acompanhamento.

**Objetivo:** na fase marcada como espera (Check Q/Q Corte), a OS começa sozinha quando o card entra e termina quando
ele passa para a próxima fase. Ela não tem funcionário, e o tempo conta como espera.

**Arquitetura:**

- **Migration:** cria `production_phases.waits` e `production_order_steps.waiting`, e recria
  `production_order_steps_timeline` para aceitar a OS de espera sem funcionário.
- **Regras** (`src/lib/pcp/kanban-rules.ts`): a OS de espera não segura o card e não se finaliza nem se pausa à mão.
- **Repositório:**
  - o `move` inicia e termina a espera na mesma transação;
  - o quadro mostra a espera com a marca `waiting` e conta esse tempo como espera.

**Stack:** Next.js 15.5 e React no cliente; `pg` 8.23.0 no PostgreSQL 17 (Supabase); testes com Vitest 5 e
`node:test` sobre PostgreSQL descartável em Docker.

**Contexto:**

- [Desenho aprovado](../specs/2026-12-10-chamado-10-coluna-espera-design.md).
- A branch `claude/chamado-10-espera` saiu da `main` em 0035f85, que já tem os chamados nº 6, 8 e 9.

## Restrições globais

- Node.js 22.13 ou superior na linha 22.
- Para `npm run test:postgres`: Docker em execução e a porta 55436 livre. A suíte aplica todas as migrations de
  `supabase/operational/migrations/` em ordem.
- Para `npm run test:vitest`: Java 21 no PATH (`PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH"`).
- Nenhuma dependência nova.
- O repositório é público: logs, testes e exemplos não levam nome, e-mail, crachá real nem id de usuário.
- Textos para o usuário em português do Brasil, no tom das mensagens do quadro.
- A migration só é aplicada no banco hospedado com autorização explícita do usuário. A aplicação acontece **antes**
  do deploy do código.
- `npm run lint` e `npm run typecheck:ci` não podem aumentar as baselines.
- Falhas instáveis conhecidas no PostgreSQL, sob carga, sem relação com este trabalho:
  - timeout de conexão;
  - "could not serialize access";
  - `operational-write.integration.ts:545`;
  - `operational.integration.ts:170`;
  - testes do `operational-cutover`.

  Se só elas falharem, rode de novo uma vez e registre.

## Arquivos

| Arquivo | Responsabilidade | Tarefa |
| --- | --- | --- |
| `supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql` (novo) | Colunas `waits` e `waiting` e regra da linha do tempo | 1 |
| `supabase/operational/README.md` | Linha de conferência da migration | 1 |
| `src/lib/pcp/kanban-rules.ts` | `KanbanStep.waiting`, `nextColumn`, `finishError` e `pauseError` | 2 |
| `src/server/persistence/postgres-pcp-kanban.ts` | `loadOrder`, `move` e `board` | 3 |
| `src/server/persistence/pcp-kanban-contract.ts` | `BoardStep.waiting` | 3 |
| `src/app/producao/quadro/BoardClient.tsx` | "aguardando" na linha e nas etiquetas | 4 |

Testes:

- `tests/operations/pcp-kanban-rules.test.ts`;
- `tests/postgres/pcp-engineering.integration.ts`.

---

### Tarefa 1: migration da coluna de espera

**Arquivos:**
- Criar: `supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql`
- Modificar: `supabase/operational/README.md`, na tabela de conferência, logo depois da linha `pcp_bling_queue_sources`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`, com um teste novo no fim do arquivo.

**Interfaces:**
- Produz:
  - `brsteel_pcp.production_phases.waits` (`boolean not null default false`);
  - `brsteel_pcp.production_order_steps.waiting` (`boolean not null default false`);
  - a regra `production_order_steps_timeline`, que passa a aceitar OS de espera sem funcionário.

- [ ] **Passo 1: escrever o teste que falha**

No fim de `tests/postgres/pcp-engineering.integration.ts`:

```ts
test('migration da coluna de espera (chamado nº 10): fase com waits e OS de espera sem funcionário', async () => {
  const op = (await pool.query('select id, phase_id from brsteel_pcp.production_operations order by code limit 1')).rows[0];
  assert.equal((await pool.query('select waits from brsteel_pcp.production_phases where id = $1', [op.phase_id])).rows[0].waits, false);
  const orderId = (await pool.query(`insert into brsteel_pcp.production_orders (kind, sku, quantity, status, phase_id, created_by)
    values ('semanal', 'SKU-ESPERA-10', 1, 'produzindo', $1, 'teste') returning id`, [op.phase_id])).rows[0].id as string;
  // OS de espera, sem funcionário: aceita em execução e executada.
  const stepId = (await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position, status, waiting, started_at)
    values ($1, $2, 0, 'em_execucao', true, now()) returning id`, [orderId, op.id])).rows[0].id as string;
  await pool.query(`update brsteel_pcp.production_order_steps set status = 'executada', finished_at = now() where id = $1`, [stepId]);
  // OS comum em execução sem funcionário continua recusada.
  await assert.rejects(pool.query(`update brsteel_pcp.production_order_steps set status = 'em_execucao', waiting = false, finished_at = null where id = $1`, [stepId]),
    /production_order_steps_timeline/);
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: o teste novo FALHA com `column "waits" does not exist`. Procure "not ok" e a mensagem na saída.

- [ ] **Passo 3: criar a migration**

Criar `supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql`:

```sql
-- Coluna de espera (chamado nº 10): numa fase marcada com `waits`, a OS começa sozinha quando o card entra e termina
-- quando ele sai para a próxima fase. A OS de espera (`waiting`) não tem funcionário: ninguém a executa.
begin;

alter table brsteel_pcp.production_phases add column waits boolean not null default false;
update brsteel_pcp.production_phases set waits = true where name = 'Check Q/Q Corte';

alter table brsteel_pcp.production_order_steps add column waiting boolean not null default false;
alter table brsteel_pcp.production_order_steps drop constraint production_order_steps_timeline;
alter table brsteel_pcp.production_order_steps add constraint production_order_steps_timeline check (
  (status = 'aberto' and worker_id is null and started_at is null and finished_at is null)
  or (status = 'em_execucao' and finished_at is null
      and ((worker_id is not null and started_at is not null)
        or (imported and worker_id is null and started_at is null)
        or (waiting and worker_id is null and started_at is not null)))
  or (status = 'executada'
      and ((worker_id is not null and started_at is not null and finished_at is not null and finished_at >= started_at)
        or (imported and worker_id is null and started_at is null)
        or (waiting and worker_id is null and started_at is not null and finished_at is not null and finished_at >= started_at))));

commit;
```

- [ ] **Passo 4: linha de conferência no README operacional**

Em `supabase/operational/README.md`, logo depois da linha da tabela que começa com `| \`pcp_bling_queue_sources\``,
acrescente:

```md
| `pcp_waiting_phase` | `select count(*) from information_schema.columns where table_schema='brsteel_pcp' and ((table_name='production_phases' and column_name='waits') or (table_name='production_order_steps' and column_name='waiting'))` | 2 |
```

- [ ] **Passo 5: rodar e ver passar**

Rodar: `npm run test:postgres`
Esperado: PASSA, com o teste novo incluído. A troca da regra da linha do tempo não pode quebrar nenhum teste
existente.

- [ ] **Passo 6: commit**

```bash
git add supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql supabase/operational/README.md tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): migration da coluna de espera do Kanban" -m "Chamado nº 10. production_phases.waits (ligado na Check Q/Q Corte) e production_order_steps.waiting; a regra da linha do tempo aceita OS de espera sem funcionário." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 2: regras da OS de espera

**Arquivos:**
- Modificar: `src/lib/pcp/kanban-rules.ts`. Muda o tipo `KanbanStep` e as funções `nextColumn`, `finishError` e
  `pauseError`, e entra uma constante nova.
- Teste: `tests/operations/pcp-kanban-rules.test.ts`.

**Interfaces:**
- Produz: o campo `KanbanStep.waiting?: boolean`.
- Produz: `nextColumn`, que deixa de travar o card na OS de espera em execução.
- Produz: `finishError` e `pauseError`, que recusam a OS de espera com "A espera termina quando o card passa para a
  próxima fase."

- [ ] **Passo 1: escrever o teste que falha**

No fim de `tests/operations/pcp-kanban-rules.test.ts`:

```ts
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
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: FALHA. `nextColumn(naEspera)` dá `null` em vez de `'F-dobra'`, e `finishError` dá outra mensagem.

- [ ] **Passo 3: implementar**

Em `src/lib/pcp/kanban-rules.ts`:

1. No tipo `KanbanStep`, logo depois de `paused?: boolean;` e do comentário dele, acrescente:

```ts
  /** OS de espera (chamado nº 10): começa sozinha quando o card entra na fase e termina quando ele sai, sem funcionário. */
  waiting?: boolean;
```

2. Troque a função `nextColumn` inteira por:

```ts
export function nextColumn(order: KanbanOrder): string | null {
  if (order.status === 'concluido' || order.status === 'encerrado' || order.status === 'suspenso') return null;
  const current = currentStep(order);
  // A OS de espera não segura o card: ela termina quando o card sai da fase (chamado nº 10).
  if (current && current.status !== 'executada' && !current.waiting) return null;
  const next = byPosition(order.steps).find(s => s.status !== 'executada' && !(s.waiting && s.phaseId === order.phaseId));
  if (!next) return DONE;
  return next.phaseId === order.phaseId ? null : next.phaseId;
}
```

3. Logo depois da linha `const OFF_BOARD = 'Esta OP não está mais no quadro.';`, acrescente:

```ts
const WAITING_ENDS = 'A espera termina quando o card passa para a próxima fase.';
```

4. Em `finishError` e em `pauseError`, logo depois da linha `if (!step) return 'OS não encontrada nesta OP.';` de
   cada uma, acrescente:

```ts
  if (step.waiting) return WAITING_ENDS;
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: PASSA, todos os testes do arquivo.

- [ ] **Passo 5: lint, tipos e commit**

Rodar: `npx eslint src/lib/pcp/kanban-rules.ts tests/operations/pcp-kanban-rules.test.ts && npm run typecheck:ci`
Esperado: sem erro novo. A baseline é de 25 diagnósticos, com limite de 25.

```bash
git add src/lib/pcp/kanban-rules.ts tests/operations/pcp-kanban-rules.test.ts
git commit -m "feat(pcp): regras da OS de espera no Kanban" -m "Chamado nº 10. A OS de espera em execução não segura o card e não se finaliza nem se pausa à mão." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 3: a espera começa ao entrar e termina ao sair

**Arquivos:**
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts`, em `OrderStepRow`, `loadOrder`, `move` e `board`.
- Modificar: `src/server/persistence/pcp-kanban-contract.ts`, em `BoardStep`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`, com um teste novo no fim do arquivo.

**Interfaces:**
- Consome: as colunas da Tarefa 1 e `KanbanStep.waiting` e `nextColumn` da Tarefa 2.
- Produz: `BoardStep.waiting: boolean`.
- Produz: na OS de espera, `waitMinutes` com o tempo na coluna e `runMinutes` igual a `null`.

- [ ] **Passo 1: escrever o teste que falha**

No fim de `tests/postgres/pcp-engineering.integration.ts`:

```ts
test('coluna de espera: a OS começa ao entrar e termina ao sair, sem funcionário (chamado nº 10)', async () => {
  const { createPostgresKanbanRepository } = await import('@/server/persistence/postgres-pcp-kanban');
  const kanban = createPostgresKanbanRepository(writerPool);
  const asAdmin = { userId: 'admin', source: 'web' as const, clientId: null, idempotencyKey: null, isAdmin: true };
  const snapshot = (await repo.read()).data;
  const check = snapshot.operations.find(o => o.name === 'Check Q/Q Corte')!;
  const dobrar = snapshot.operations.find(o => o.name === 'Dobrar')!;
  await pool.query('update brsteel_pcp.production_phases set waits = true where id = $1', [check.phaseId]);
  try {
    const orderId = (await pool.query(`insert into brsteel_pcp.production_orders (kind, sku, quantity, status, created_by)
      values ('semanal', 'SKU-ESPERA-10', 1, 'a_produzir', 'teste') returning id`)).rows[0].id as string;
    const stepIds = (await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position)
      values ($1, $2, 0), ($1, $3, 1) returning id`, [orderId, check.id, dobrar.id])).rows.map(r => r.id as string);
    const card = async () => (await kanban.board(asAdmin)).data.cards.find(c => c.id === orderId)!;

    // Entrou na espera: a OS começa sozinha, sem funcionário, e o quadro não oferece iniciar, finalizar nem pausar.
    await kanban.move(orderId, check.phaseId, asAdmin);
    let c = await card();
    assert.deepEqual([c.steps[0].status, c.steps[0].waiting, c.steps[0].workerName], ['em_execucao', true, null]);
    assert.deepEqual([c.allowed.start, c.allowed.finishStepId, c.allowed.pauseStepId], [null, null, null]);
    assert.equal(c.allowed.moveTo, dobrar.phaseId);
    assert.equal(c.steps[0].runMinutes, null);

    // Saiu da espera com o crachá do dobrador: a espera termina e a Dobra começa.
    await kanban.move(orderId, dobrar.phaseId, asAdmin, 'K-02');
    c = await card();
    assert.deepEqual(c.steps.map(s => [s.status, s.workerName]), [['executada', null], ['em_execucao', 'Dobrador K']]);
    assert.equal(c.steps[0].runMinutes, null);
    const events = (await pool.query(`select kind, payload from brsteel_pcp.production_order_events
      where order_id = $1 and step_id = $2 order by created_at, kind`, [orderId, stepIds[0]])).rows;
    assert.deepEqual(events, [{ kind: 'start', payload: { automatic: true, waiting: true } }, { kind: 'finish', payload: { automatic: true, waiting: true } }]);
  } finally {
    await pool.query('update brsteel_pcp.production_phases set waits = false where id = $1', [check.phaseId]);
  }
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA no teste novo. A OS da Check Q/Q Corte continua `aberto`, ou `c.steps[0].waiting` vem `undefined`.

- [ ] **Passo 3: contrato**

Em `src/server/persistence/pcp-kanban-contract.ts`, no tipo `BoardStep`, logo depois da linha `imported: boolean;`,
acrescente:

```ts
  /** OS de espera (chamado nº 10): começa e termina sozinha, sem funcionário; o tempo conta como espera. */
  waiting: boolean;
```

- [ ] **Passo 4: repositório**

Em `src/server/persistence/postgres-pcp-kanban.ts`:

1. Em `OrderStepRow`, troque `worker_id: string | null; predecessor_step_id: string | null; paused: boolean };` por
   `worker_id: string | null; predecessor_step_id: string | null; paused: boolean; waiting: boolean };`.
2. Em `loadOrder`, no `json_build_object` das OS, troque
   `'status', t.status, 'worker_id', t.worker_id, 'predecessor_step_id', t.predecessor_step_id,` por
   `'status', t.status, 'worker_id', t.worker_id, 'predecessor_step_id', t.predecessor_step_id, 'waiting', t.waiting,`.
   No mapeamento logo abaixo, troque `paused: Boolean(s.paused) })),` por
   `paused: Boolean(s.paused), waiting: Boolean(s.waiting) })),`.
3. Em `move`, troque as duas linhas:

```ts
        const asksBadge = target !== DONE && Boolean((await client.query(
          'select asks_badge from brsteel_pcp.production_phases where id = $1', [target])).rows[0]?.asks_badge);
```

   por:

```ts
        const targetPhase = target === DONE ? undefined : (await client.query(
          'select asks_badge, waits from brsteel_pcp.production_phases where id = $1', [target])).rows[0] as Row | undefined;
        // Coluna de espera não pede crachá: a OS começa sozinha, sem funcionário (chamado nº 10).
        const waits = Boolean(targetPhase?.waits);
        const asksBadge = Boolean(targetPhase?.asks_badge) && !waits;
```

4. Ainda em `move`, logo antes da linha `if (executor) {`, acrescente:

```ts
        // Chamado nº 10: saindo de uma coluna de espera, a espera termina; entrando numa, ela começa sozinha.
        const leavingWait = order.steps.find(s => s.phaseId === order.phaseId && s.waiting && s.status === 'em_execucao');
        if (leavingWait) {
          await client.query(`update brsteel_pcp.production_order_steps set status = 'executada', finished_at = now() where id = $1`, [leavingWait.id]);
          await event(client, { orderId, stepId: leavingWait.id, kind: 'finish', userId: actor.userId, payload: { automatic: true, waiting: true } });
          await recordWriteAudit(client, { operation: 'pcp.finishStep', actor, target: { collection: 'pcp.orderSteps', id: leavingWait.id } });
        }
        const waitStep = waits ? order.steps.find(s => s.phaseId === target && s.status === 'aberto') : undefined;
        if (waitStep) {
          await client.query(`update brsteel_pcp.production_order_steps set status = 'em_execucao', waiting = true, started_at = now() where id = $1`, [waitStep.id]);
          await event(client, { orderId, stepId: waitStep.id, kind: 'start', userId: actor.userId, payload: { automatic: true, waiting: true } });
          await recordWriteAudit(client, { operation: 'pcp.startStep', actor, target: { collection: 'pcp.orderSteps', id: waitStep.id } });
        }
```

5. No `board`:
   - Na consulta das OS, troque
     `t.worker_id, w.name as worker_name, t.started_at, t.finished_at, t.notes, t.predecessor_step_id, t.imported`
     por
     `t.worker_id, w.name as worker_name, t.started_at, t.finished_at, t.notes, t.predecessor_step_id, t.imported, t.waiting`.
   - No `state`, troque `paused: pauses.some(p => p.step_id === s.id && !p.resumed_at) })),` por
     `paused: pauses.some(p => p.step_id === s.id && !p.resumed_at), waiting: Boolean(s.waiting) })),`.
   - Logo depois da linha `const run = minutes(s.started_at, s.finished_at ?? null);`, acrescente:

```ts
            const waiting = Boolean(s.waiting);
            const before = i > 0 && orderSteps[i - 1].finished_at ? minutes(orderSteps[i - 1].finished_at, s.started_at ?? null) : null;
```

   - Troque as três linhas:

```ts
              waitMinutes: i > 0 && orderSteps[i - 1].finished_at ? minutes(orderSteps[i - 1].finished_at, s.started_at ?? null) : null,
              runMinutes: run === null ? null : Math.max(0, run - pausedMinutes), pausedMinutes, pausedSince: open ? iso(open.paused_at) : null,
              imported: Boolean(s.imported) };
```

   por:

```ts
              // OS de espera (chamado nº 10): o tempo na coluna conta como espera, não como execução.
              waitMinutes: waiting ? (before ?? 0) + (run ?? 0) : before,
              runMinutes: waiting || run === null ? null : Math.max(0, run - pausedMinutes), pausedMinutes, pausedSince: open ? iso(open.paused_at) : null,
              imported: Boolean(s.imported), waiting };
```

- [ ] **Passo 5: rodar e ver passar**

Rodar: `npm run test:postgres`
Esperado: PASSA, com o teste novo. Os testes de contagem de consultas do chamado nº 6 continuam passando, porque a
consulta do `asks_badge` agora traz `waits` junto.

- [ ] **Passo 6: lint, tipos e commit**

Rodar: `npx eslint src/server/persistence/postgres-pcp-kanban.ts src/server/persistence/pcp-kanban-contract.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: sem erro novo. Se o typecheck acusar o `BoardClient.tsx` por causa do campo novo, siga para a Tarefa 4
antes de commitar, ou inclua nela a correção mínima.

```bash
git add src/server/persistence/postgres-pcp-kanban.ts src/server/persistence/pcp-kanban-contract.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): coluna de espera começa e termina sozinha" -m "Chamado nº 10. Ao entrar na fase de espera, a OS começa sem funcionário; ao sair, termina na mesma transação; o quadro conta o tempo como espera." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 4: tela mostra "aguardando"

**Arquivos:**
- Modificar: `src/app/producao/quadro/BoardClient.tsx`.

**Interfaces:**
- Consome: `BoardStep.waiting` e `waitMinutes`, ambos da Tarefa 3.

A tela não tem teste automático. A conferência é por typecheck e lint, e o comportamento vem das regras testadas.

- [ ] **Passo 1: aplicar as mudanças**

Em `src/app/producao/quadro/BoardClient.tsx`:

1. Logo depois da linha `const STEP_LABEL: Record<string, string> = …;`, acrescente:

```tsx
/** Etiqueta da OS: a de espera em execução aparece como "aguardando" (chamado nº 10). */
const stepLabel = (s: { status: string; waiting: boolean }) => (s.waiting && s.status === 'em_execucao' ? 'aguardando' : STEP_LABEL[s.status]);
```

2. Nos chips das OS, troque `title={\`${s.operationName}: ${STEP_LABEL[s.status]}\`}` por
   `title={\`${s.operationName}: ${stepLabel(s)}\`}`.
3. Nos detalhes, troque `· {STEP_LABEL[s.status]}` por `· {stepLabel(s)}`.
4. Troque a linha da OS em andamento, as três linhas que começam com `{running && <div className="text-xs text-amber-700 dark:text-amber-300">{running.imported`,
   por:

```tsx
      {running && <div className="text-xs text-amber-700 dark:text-amber-300">{running.imported
        ? <>{running.operationName}: em execução, iniciada no <IappLogo /></>
        : running.waiting
          ? <>{running.operationName}: aguardando desde {time(running.startedAt)} · {formatMinutes(running.waitMinutes)} úteis</>
          : <>{running.operationName}: {running.workerName} desde {time(running.startedAt)} · {formatMinutes(running.runMinutes)} úteis</>}</div>}
```

- [ ] **Passo 2: lint, tipos e commit**

Rodar: `npx eslint src/app/producao/quadro && npm run typecheck:ci`
Esperado: sem erro novo.

```bash
git add src/app/producao/quadro/BoardClient.tsx
git commit -m "feat(pcp): quadro mostra a OS de espera como aguardando" -m "Chamado nº 10." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 5: verificar, aplicar a migration e publicar (com autorização)

Esta tarefa fica com o controlador, não com um subagente.

- [ ] **Passo 1: suítes completas**

Rodar, uma de cada vez:

- `npm run lint`
- `npm run typecheck:ci`
- `PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH" npm run test:vitest`
- `npm run test:postgres`

- [ ] **Passo 2: aplicar a migration em produção (só com autorização explícita do usuário)**

Use um diretório isolado do Supabase CLI.

1. Confira o destino: `select version()` deve dar PostgreSQL 17.11, e o projeto deve ser o Brsteel.
2. Aplique a migration:

```bash
supabase db query --linked --project-ref mmewkphsrnttkzvpyddv --workdir "$D" -f supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql
```

3. Confira:
   - a consulta `pcp_waiting_phase` do README deve dar 2;
   - `select name, waits from brsteel_pcp.production_phases where waits` deve mostrar só a Check Q/Q Corte.

- [ ] **Passo 3: publicar (só com autorização explícita do usuário)**

1. Abra o PR contra a `main`. A descrição precisa dizer que a migration já foi aplicada.
2. Espere o CI passar e faça o merge.
3. Confira o deploy da Vercel.
