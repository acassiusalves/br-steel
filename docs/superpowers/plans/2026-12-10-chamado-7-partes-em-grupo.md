# Chamado nº 7: partes em grupo no Kanban — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** permitir que o líder passe partes de OP para o Corte em grupo, com um crachá só, e finalize o Corte de
várias partes de uma vez, sem perda, numa transação que recusa o grupo inteiro se algum card for recusado.

**Arquitetura:**
- O repositório do Kanban ganha `moveMany` e `finishMany`, que reaproveitam a lógica de cada card. O corpo de `move` e
  de `finish` sai para funções internas que recebem a transação.
- As operações validam a lista: de 1 a 100 OPs, sem repetir.
- A tela ganha uma caixa de seleção nos cards de parte e uma barra no topo da coluna. A regra dos botões da barra é uma
  função pura.

**Tecnologias:** Next.js 15 (App Router), TypeScript, zod, PostgreSQL (`pg`), Vitest e `node --test` para a integração
com PostgreSQL.

Desenho aprovado: [2026-12-10-chamado-7-partes-em-grupo-design.md](../specs/2026-12-10-chamado-7-partes-em-grupo-design.md).

## Restrições globais

- Nenhuma dependência nova.
- O repositório é público: nada de dado pessoal. Os testes usam valores sintéticos.
- Textos para o usuário em português do Brasil, no tom das mensagens do quadro.
- `npm run lint` não pode passar de 0 erros e 28 avisos. `npm run typecheck:ci` não pode passar de 25 diagnósticos.
- **Chamado nº 6:**
  - o quadro faz no máximo 8 consultas, e o mover numa fase comum no máximo 9;
  - a autorização vem antes de qualquer consulta ao crachá;
  - o movimento repetido é idempotente;
  - toda gravação devolve o quadro atualizado.
- **Chamado nº 8:** finalizar a última OS conclui a OP.
- **Chamado nº 9:**
  - a OP mãe de corte conclui quando a última parte sai do quadro;
  - OP fora do quadro recusa iniciar, finalizar e pausar.
- **Chamado nº 10:** a coluna de espera começa e termina sozinha. O card sai da espera para a fase seguinte com
  crachá.
- **Grupo:**
  - até 100 OPs por ação, sem repetir;
  - tudo ou nada: uma recusa desfaz o grupo inteiro;
  - a mensagem é "OP {número}: {motivo} Nada foi gravado.";
  - finalizar em grupo é sempre sem perda e sem observação.
- **Falhas instáveis já conhecidas, sem relação com esta mudança:**
  - timeout de conexão do pg;
  - "could not serialize access";
  - `operational-write.integration.ts:545`;
  - `operational.integration.ts:170`;
  - `operational-return.integration.ts` com "Connection terminated due to connection timeout";
  - testes de operational-cutover;
  - `tests/operations/webhook-queue.test.ts`.
- **Mensagens de commit:** no estilo do repositório, terminando com o parágrafo
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Arquivos

| Arquivo | Responsabilidade | Tarefas |
| --- | --- | --- |
| `src/server/persistence/pcp-kanban-contract.ts` | contrato do repositório: `moveMany` e `finishMany` | 1, 2 |
| `src/server/persistence/postgres-pcp-kanban.ts` | funções internas por card, `loadGroup`, `inGroup`, `moveMany` e `finishMany` | 1, 2 |
| `tests/postgres/pcp-engineering.integration.ts` | testes de integração do grupo | 1, 2 |
| `tests/operations/production-kanban-operations.test.ts` | repositório falso e validação das operações | 1, 2, 3 |
| `src/server/operations/production-kanban.ts` | operações `moveMany` e `finishMany` | 3 |
| `src/app/api/operations/production-kanban/route.ts` | ações novas na rota | 3 |
| `src/services/production-kanban-service.ts` | `moveCards` e `finishSteps` | 3 |
| `src/app/producao/quadro/board-selection.ts` (novo) | regra pura da seleção e aviso da finalização em grupo | 4 |
| `tests/operations/board-selection.test.ts` (novo) | testes da regra pura | 4 |
| `src/app/producao/quadro/BoardClient.tsx` | caixa de seleção, barra da coluna e diálogos | 5 |

---

### Tarefa 1: passar em grupo no repositório

**Arquivos:**
- Modificar: `src/server/persistence/pcp-kanban-contract.ts`, interface `KanbanRepository`
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts`: import das regras, `loadOrder`, novas funções depois de
  `event`, método `move`, novo método `moveMany`
- Modificar: `tests/operations/production-kanban-operations.test.ts`, repositório falso
- Teste: `tests/postgres/pcp-engineering.integration.ts`, novo teste no fim do arquivo

**Interfaces:**
- Consome: `moveError`, `repeatedMove`, `repeatedMoveError`, `startError`, `waitStepOf` e `columnOf`, de
  `@/lib/pcp/kanban-rules`, sem mudança.
- Produz, para a Tarefa 2:
  - `type People = Awaited<ReturnType<typeof loadPeople>>`;
  - `type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>`, que agora traz `label: string`;
  - `loadGroup(client, orderIds): Promise<LoadedOrder[]>`;
  - `inGroup<T>(order, run): Promise<T>`.
- Produz, para a Tarefa 3: no contrato,
  `moveMany(orderIds: string[], target: string, actor: BoardActor, badge: string | null): Promise<OperationResult<null>>`.

- [ ] **Passo 1: escrever o teste de integração que falha**

Acrescente no fim de `tests/postgres/pcp-engineering.integration.ts`:

```ts
test('passar partes em grupo para o Corte com um crachá, tudo ou nada (chamado nº 7)', async () => {
  const { createPostgresKanbanRepository } = await import('@/server/persistence/postgres-pcp-kanban');
  const kanban = createPostgresKanbanRepository(writerPool);
  const asAdmin = { userId: 'admin', source: 'web' as const, clientId: null, idempotencyKey: null, isAdmin: true };
  const semEquipe = { userId: 'u-sem-equipe-7', source: 'web' as const, clientId: null, idempotencyKey: null, isAdmin: false };
  const cortar = (await pool.query('select id, phase_id from brsteel_pcp.production_operations order by code limit 1')).rows[0] as { id: string; phase_id: string };
  const cortador = (await repo.saveWorker(null, { name: 'Cortador G', badge: 'G-01', kind: 'Kanban', active: true, userId: null, operationIds: [cortar.id] }, actor)).data.id;
  await repo.saveWorker(null, { name: 'Cortador H', badge: 'G-02', kind: 'Kanban', active: true, userId: null, operationIds: [cortar.id] }, actor);
  const motherId = (await pool.query(`insert into brsteel_pcp.production_orders (kind, sku, quantity, status, created_by)
    values ('corte', 'SKU-GRUPO-7', 1, 'a_produzir', 'teste') returning id`)).rows[0].id as string;
  await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position) values ($1, $2, 0)`, [motherId, cortar.id]);
  const part = async () => {
    const id = (await pool.query(`insert into brsteel_pcp.production_orders (kind, sku, quantity, status, parent_order_id, created_by)
      values ('corte', 'SKU-PARTE-7', 1, 'a_produzir', $1, 'teste') returning id`, [motherId])).rows[0].id as string;
    const stepId = (await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position)
      values ($1, $2, 0) returning id`, [id, cortar.id])).rows[0].id as string;
    return { id, stepId };
  };
  const [a, b, c, d, e] = [await part(), await part(), await part(), await part(), await part()];
  const step = async (id: string) => (await pool.query('select status, worker_id from brsteel_pcp.production_order_steps where id = $1', [id])).rows[0];
  const order = async (id: string) => (await pool.query('select status, phase_id from brsteel_pcp.production_orders where id = $1', [id])).rows[0];
  const events = async (orderId: string, kind: string) => Number((await pool.query(
    'select count(*) from brsteel_pcp.production_order_events where order_id = $1 and kind = $2', [orderId, kind])).rows[0].count);
  const audits = async (operation: string, targetId: string) => Number((await pool.query(
    'select count(*) from brsteel_write.audit where operation = $1 and target_id = $2', [operation, targetId])).rows[0].count);
  const label = async (id: string) => String((await pool.query('select number from brsteel_pcp.production_orders where id = $1', [id])).rows[0].number).padStart(7, '0');

  // Autorização antes do crachá (chamado nº 6): quem não lidera a fase é recusado mesmo com crachá inexistente.
  const firstOfAb = [a.id, b.id].sort()[0];
  await assert.rejects(kanban.moveMany([a.id, b.id], cortar.phase_id, semEquipe, 'CRACHA-INEXISTENTE'),
    { message: new RegExp(`^OP ${await label(firstOfAb)}: Só o líder da equipe desta fase pode passar o card adiante\\. Nada foi gravado\\.$`) });

  // Três partes com um crachá: as três OS começam com o funcionário, cada card com o seu evento e as suas auditorias.
  await kanban.moveMany([a.id, b.id, c.id], cortar.phase_id, asAdmin, 'G-01');
  for (const p of [a, b, c]) {
    assert.deepEqual(await step(p.stepId), { status: 'em_execucao', worker_id: cortador });
    assert.deepEqual(await order(p.id), { status: 'produzindo', phase_id: cortar.phase_id });
    assert.equal(await events(p.id, 'move'), 1);
    assert.equal(await events(p.id, 'start'), 1);
    assert.equal(await audits('pcp.moveOrder', p.id), 1);
    assert.equal(await audits('pcp.startStep', p.stepId), 1);
  }

  // Uma parte já no Corte com o mesmo funcionário (clique repetido): o grupo passa e ela não ganha outro evento.
  await kanban.moveMany([a.id, d.id], cortar.phase_id, asAdmin, 'G-01');
  assert.equal(await events(a.id, 'move'), 1);
  assert.equal(await events(a.id, 'start'), 1);
  assert.deepEqual(await step(d.stepId), { status: 'em_execucao', worker_id: cortador });

  // Tudo ou nada: a parte b está no Corte com outra pessoa, então o grupo é recusado e e continua em "A produzir".
  await assert.rejects(kanban.moveMany([b.id, e.id], cortar.phase_id, asAdmin, 'G-02'),
    { message: new RegExp(`^OP ${await label(b.id)}: Este card já está nesta coluna, com outra pessoa\\. Nada foi gravado\\.$`) });
  assert.deepEqual(await step(e.stepId), { status: 'aberto', worker_id: null });
  assert.deepEqual(await order(e.id), { status: 'a_produzir', phase_id: null });
  assert.equal(await events(e.id, 'move'), 0);

  // Lista com OP repetida ou com mais de 100 OPs: recusada antes de qualquer gravação.
  await assert.rejects(kanban.moveMany([e.id, e.id], cortar.phase_id, asAdmin, 'G-01'), /mais de uma vez/);
  await assert.rejects(kanban.moveMany(Array.from({ length: 101 }, () => crypto.randomUUID()), cortar.phase_id, asAdmin, 'G-01'), /no máximo 100/);
  assert.equal(await events(e.id, 'move'), 0);
});
```

- [ ] **Passo 2: rodar e ver o teste falhar**

Antes, confira que a porta 55436 está livre: `docker ps --filter label=brsteel.purpose=operational-integration`
não deve listar nada. Rode, com a saída inteira num arquivo:

```bash
npm run test:postgres > /private/tmp/claude-501/s/742447301000/scratchpad/t7-1-red.log 2>&1; grep -nE "^not ok|kanban.moveMany" /private/tmp/claude-501/s/742447301000/scratchpad/t7-1-red.log
```

Esperado: `not ok` só no teste novo, com `kanban.moveMany is not a function`. As falhas instáveis listadas nas
restrições globais não contam.

- [ ] **Passo 3: acrescentar `moveMany` ao contrato**

Em `src/server/persistence/pcp-kanban-contract.ts`, logo depois da linha do `move` na interface `KanbanRepository`:

```ts
  /** Passa várias OPs para `target` numa transação só: uma recusa desfaz o grupo inteiro (chamado nº 7).
   *  Numa coluna com crachá, a OS de cada OP começa com o funcionário do crachá. */
  moveMany(orderIds: string[], target: string, actor: BoardActor, badge: string | null): Promise<OperationResult<null>>;
```

Em `tests/operations/production-kanban-operations.test.ts`, no repositório falso, troque

```ts
    move: write('move'), start: write('start'), finish: write('finish'), pause: write('pause'), resume: write('resume'),
```

por

```ts
    move: write('move'), moveMany: write('moveMany'), start: write('start'), finish: write('finish'), pause: write('pause'), resume: write('resume'),
```

- [ ] **Passo 4: `loadOrder` passa a trazer o número da OP**

Em `src/server/persistence/postgres-pcp-kanban.ts`, no import das regras, troque
`type KanbanActor, type KanbanOrder, type KanbanTeam, type PartsCount, type StepStatus,` por
`type KanbanActor, type KanbanOrder, type KanbanStep, type KanbanTeam, type PartsCount, type StepStatus,`.

Em `loadOrder`, faça três trocas.

A assinatura:

```ts
async function loadOrder(db: Queryable, orderId: string, lock: boolean): Promise<KanbanOrder & { id: string; parentId: string | null }> {
  const order = (await db.query(`select o.status, o.phase_id, o.quantity, o.kind, o.parent_order_id, ${PARTS_SQL},
```

passa a ser:

```ts
async function loadOrder(db: Queryable, orderId: string, lock: boolean): Promise<KanbanOrder & { id: string; parentId: string | null; label: string }> {
  const order = (await db.query(`select o.status, o.phase_id, o.quantity, o.kind, o.parent_order_id, o.number, o.iapp_number, ${PARTS_SQL},
```

A linha do retorno:

```ts
    id: orderId, status: order.status as KanbanOrder['status'], phaseId: (order.phase_id as string) ?? null,
```

passa a ser:

```ts
    // Número da OP como a equipe conhece: o do iApp, quando ela veio de lá (mesma regra da tela).
    id: orderId, label: (order.iapp_number as string) ?? String(order.number).padStart(7, '0'),
    status: order.status as KanbanOrder['status'], phaseId: (order.phase_id as string) ?? null,
```

- [ ] **Passo 5: funções internas do grupo e do movimento**

Logo depois do fim da função `event`, antes de `export function createPostgresKanbanRepository`, acrescente:

```ts
type People = Awaited<ReturnType<typeof loadPeople>>;
type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>;

/** Até quantas OPs uma ação em grupo grava de uma vez (chamado nº 7). */
const GROUP_LIMIT = 100;

/** OPs de uma ação em grupo (chamado nº 7), travadas sempre na mesma ordem, para dois líderes agindo juntos não se travarem. */
async function loadGroup(client: PoolClient, orderIds: readonly string[]): Promise<LoadedOrder[]> {
  if (!orderIds.length) fail('Selecione ao menos uma OP.');
  if (orderIds.length > GROUP_LIMIT) fail(`Selecione no máximo ${GROUP_LIMIT} OPs por vez.`);
  if (new Set(orderIds).size !== orderIds.length) fail('A mesma OP aparece mais de uma vez na lista.');
  const orders: LoadedOrder[] = [];
  for (const id of [...orderIds].sort()) orders.push(await loadOrder(client, id, true));
  return orders;
}

/** Recusa de um card do grupo: diz qual OP foi e que nada foi gravado, porque a transação inteira é desfeita (chamado nº 7). */
async function inGroup<T>(order: LoadedOrder, run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof OperationError && error.code === 'INVALID_INPUT') {
      throw new OperationError('INVALID_INPUT', `OP ${order.label}: ${error.message} Nada foi gravado.`);
    }
    throw error;
  }
}

/** O que o movimento de qualquer card para `target` precisa saber, lido uma vez: pessoas e a fase de destino. */
type MoveContext = { actor: BoardActor; people: People; target: string; targetPhase: Row | undefined };

async function moveContext(client: PoolClient, actor: BoardActor, target: string): Promise<MoveContext> {
  const people = await loadPeople(client, actor);
  const targetPhase = target === DONE ? undefined : (await client.query(
    'select asks_badge, waits from brsteel_pcp.production_phases where id = $1', [target])).rows[0] as Row | undefined;
  return { actor, people, target, targetPhase };
}

/** Movimento de um card já autorizado, antes do crachá. `repeat`: o card já está na coluna (clique repetido, chamado nº 6). */
type MoveCheck = { order: LoadedOrder; repeat: boolean; asksBadge: boolean; waitStep: KanbanStep | undefined; leavingWait: KanbanStep | undefined };
type MovePlan = { executor: { workerId: string; stepId: string } | null };

/** Confere quem pode passar o card, antes de qualquer consulta ao crachá (chamado nº 6). Não grava nada. */
async function authorizeMove(client: PoolClient, ctx: MoveContext, order: LoadedOrder): Promise<MoveCheck> {
  const { actor, people, target, targetPhase } = ctx;
  // Coluna de espera não pede crachá: a OS começa sozinha, sem funcionário (chamado nº 10).
  const waitStep = target === DONE ? undefined : waitStepOf(order, target, Boolean(targetPhase?.waits));
  // Num clique repetido a OS de espera já está em execução (não é mais `waitStep`), e continua sem pedir crachá.
  const alreadyWaiting = order.steps.some(s => s.phaseId === target && s.waiting);
  const asksBadge = Boolean(targetPhase?.asks_badge) && !waitStep && !alreadyWaiting;
  // A OS de espera da fase de origem termina ao sair; para a checagem do crachá ela já conta como executada.
  const leavingWait = order.steps.find(s => s.phaseId === order.phaseId && s.waiting && s.status === 'em_execucao');
  // Clique repetido ou tela desatualizada (chamado nº 6): o card já está onde o líder pediu, então não há o que gravar.
  if (columnOf(order) === target) {
    // Quem acabou de fazer este movimento pode repeti-lo, mesmo quando o roteiro aponta outro líder (OP importada
    // do iApp com OS já executadas, fase pulada).
    const denied = repeatedMoveError(order, target, people.kanbanActor, people.teams);
    if (denied && await lastMoverOf(client, order.id, target) !== actor.userId) refuse(denied);
    return { order, repeat: true, asksBadge, waitStep, leavingWait };
  }
  refuse(moveError(order, target, people.kanbanActor, people.teams));
  return { order, repeat: false, asksBadge, waitStep, leavingWait };
}

/** Com o crachá já lido: confere quem executa e escolhe a OS que começa com ele. Clique repetido não grava nada (`null`). */
function planMove(ctx: MoveContext, check: MoveCheck, worker: Row | null): MovePlan | null {
  const { order, asksBadge, leavingWait } = check;
  const { people, target } = ctx;
  if (check.repeat) {
    const repeated = repeatedMove(order, target, worker ? String(worker.id) : null);
    if (repeated === 'taken') refuse('Este card já está nesta coluna, com outra pessoa.');
    if (repeated === 'idle') refuse('Este card já está nesta coluna. Inicie a OS pelo card.');
    return null;
  }
  // Na coluna de operação, o card só entra com quem vai executar: o líder bipa o crachá e a OS começa.
  if (!asksBadge) return { executor: null };
  const w = worker ?? fail('Bipe ou digite o crachá de quem vai executar.');
  const moved: KanbanOrder = { ...order, status: 'produzindo', phaseId: target,
    steps: order.steps.map(s => s.id === leavingWait?.id ? { ...s, status: 'executada' as const } : s) };
  const step = moved.steps.find(s => s.phaseId === target && s.status === 'aberto') ?? fail('Não há OS para iniciar nesta coluna.');
  refuse(startError(moved, step.id, String(w.id), people.workerOps.get(String(w.id)) ?? [], Boolean(w.active),
    people.kanbanActor, people.teams, true));
  return { executor: { workerId: String(w.id), stepId: step.id } };
}

/** Grava o movimento de um card já conferido: coluna, evento, auditoria e as OS que começam ou terminam com ele. */
async function writeMove(client: PoolClient, ctx: MoveContext, check: MoveCheck, executor: MovePlan['executor']) {
  const { order, waitStep, leavingWait } = check;
  const { actor, people, target } = ctx;
  const orderId = order.id;
  const from = columnOf(order);
  if (target === DONE) {
    await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [orderId]);
  } else {
    await client.query(`update brsteel_pcp.production_orders set status = 'produzindo', phase_id = $2, updated_at = now() where id = $1`, [orderId, target]);
  }
  await event(client, { orderId, kind: 'move', from, to: target, workerId: people.kanbanActor.workerId, userId: actor.userId });
  await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });
  if (target === DONE) await concludeCorteMother(client, order.parentId, actor, people.kanbanActor.workerId);
  // Chamado nº 10: saindo de uma coluna de espera, a espera termina; entrando numa, ela começa sozinha.
  if (leavingWait) {
    await client.query(`update brsteel_pcp.production_order_steps set status = 'executada', finished_at = now() where id = $1`, [leavingWait.id]);
    await event(client, { orderId, stepId: leavingWait.id, kind: 'finish', userId: actor.userId, payload: { automatic: true, waiting: true } });
    await recordWriteAudit(client, { operation: 'pcp.finishStep', actor, target: { collection: 'pcp.orderSteps', id: leavingWait.id } });
  }
  if (waitStep) {
    await client.query(`update brsteel_pcp.production_order_steps set status = 'em_execucao', waiting = true, started_at = now() where id = $1`, [waitStep.id]);
    await event(client, { orderId, stepId: waitStep.id, kind: 'start', userId: actor.userId, payload: { automatic: true, waiting: true } });
    await recordWriteAudit(client, { operation: 'pcp.startStep', actor, target: { collection: 'pcp.orderSteps', id: waitStep.id } });
  }
  if (executor) {
    await client.query(`update brsteel_pcp.production_order_steps set status = 'em_execucao', worker_id = $2, started_at = now() where id = $1`,
      [executor.stepId, executor.workerId]);
    await event(client, { orderId, stepId: executor.stepId, kind: 'start', workerId: executor.workerId, userId: actor.userId, payload: { badge: true } });
    await recordWriteAudit(client, { operation: 'pcp.startStep', actor, target: { collection: 'pcp.orderSteps', id: executor.stepId } });
  }
}
```

- [ ] **Passo 6: `move` usa as funções internas; acrescentar `moveMany`**

Substitua o método `async move(orderId: string, target: string, actor: BoardActor, badge?: string | null) { … },`
inteiro, da linha `async move(` até o `},` antes de `async start(`, por:

```ts
    async move(orderId: string, target: string, actor: BoardActor, badge?: string | null) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const ctx = await moveContext(client, actor, target);
        const check = await authorizeMove(client, ctx, order);
        // O crachá só é lido depois da autorização (chamado nº 6).
        const plan = planMove(ctx, check, check.asksBadge ? workerByBadge(ctx.people.workers, badge) : null);
        if (plan) await writeMove(client, ctx, check, plan.executor);
        return result(null, 'postgres');
      });
    },

    async moveMany(orderIds: string[], target: string, actor: BoardActor, badge: string | null) {
      return withOperationalWrite(pool, async client => {
        const orders = await loadGroup(client, orderIds);
        const ctx = await moveContext(client, actor, target);
        // Autorização de todos os cards antes de qualquer consulta ao crachá (chamado nº 6).
        const checks: MoveCheck[] = [];
        for (const order of orders) checks.push(await inGroup(order, () => authorizeMove(client, ctx, order)));
        const worker = checks.some(c => c.asksBadge) ? workerByBadge(ctx.people.workers, badge) : null;
        const plans: (MovePlan | null)[] = [];
        for (const check of checks) plans.push(await inGroup(check.order, () => planMove(ctx, check, check.asksBadge ? worker : null)));
        // Só grava depois que todos os cards passaram nas conferências.
        for (let i = 0; i < checks.length; i++) {
          const plan = plans[i];
          if (plan) await writeMove(client, ctx, checks[i], plan.executor);
        }
        return result(null, 'postgres');
      });
    },
```

O `move` de um card faz as mesmas consultas, na mesma ordem: `loadOrder`, `loadPeople` e a fase de destino. O teste
de contagem do chamado nº 6 (mover ≤ 9) continua valendo sem mudança.

- [ ] **Passo 7: rodar e ver o teste passar**

```bash
npm run test:postgres > /private/tmp/claude-501/s/742447301000/scratchpad/t7-1-green.log 2>&1; grep -nE "^not ok|^# (tests|pass|fail)" /private/tmp/claude-501/s/742447301000/scratchpad/t7-1-green.log
```

Esperado:
- o teste novo passa;
- nenhum `not ok` fora das falhas instáveis listadas;
- passam também os testes do Kanban: contagem do nº 6, espera do nº 10, mãe de corte do nº 9.

- [ ] **Passo 8: lint, typecheck e testes unitários do Kanban**

```bash
npx eslint src/server/persistence src/app/api/operations/production-kanban tests/operations/production-kanban-operations.test.ts && npm run typecheck:ci && npx vitest run tests/operations/production-kanban-operations.test.ts tests/operations/pcp-kanban-rules.test.ts
```

Esperado:
- eslint sem erros;
- `Typecheck dentro da baseline: 25 diagnóstico(s) preexistente(s), limite 25.`;
- vitest todo verde.

- [ ] **Passo 9: commit**

```bash
git add src/server/persistence/pcp-kanban-contract.ts src/server/persistence/postgres-pcp-kanban.ts tests/postgres/pcp-engineering.integration.ts tests/operations/production-kanban-operations.test.ts
git commit -m "feat(pcp): passar partes em grupo no Kanban, tudo ou nada" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 2: finalizar em grupo no repositório

**Arquivos:**
- Modificar: `src/server/persistence/pcp-kanban-contract.ts`, interface `KanbanRepository`
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts`: nova função `finishStepOf` depois de `writeMove`, método
  `finish`, novo método `finishMany`
- Modificar: `tests/operations/production-kanban-operations.test.ts`, repositório falso
- Teste: `tests/postgres/pcp-engineering.integration.ts`, novo teste no fim do arquivo

**Interfaces:**
- Consome, da Tarefa 1: `People`, `LoadedOrder` (com `label`), `loadGroup` e `inGroup`. Também usa os helpers que já
  existem no arquivo de teste: `corteFamily(parts)`, que cria a mãe em "A produzir" e as partes no Corte com a OS
  "Cortar" em execução, e `pool`.
- Produz, para a Tarefa 3: no contrato,
  `finishMany(items: { orderId: string; stepId: string }[], actor: BoardActor): Promise<OperationResult<null>>`.

- [ ] **Passo 1: escrever o teste de integração que falha**

Acrescente no fim de `tests/postgres/pcp-engineering.integration.ts`:

```ts
test('finalizar partes em grupo: as partes e a mãe concluem, tudo ou nada (chamado nº 7)', async () => {
  const { createPostgresKanbanRepository } = await import('@/server/persistence/postgres-pcp-kanban');
  const kanban = createPostgresKanbanRepository(writerPool);
  const asAdmin = { userId: 'admin', source: 'web' as const, clientId: null, idempotencyKey: null, isAdmin: true };
  const status = async (id: string) => (await pool.query('select status from brsteel_pcp.production_orders where id = $1', [id])).rows[0].status as string;
  const stepStatus = async (id: string) => (await pool.query('select status from brsteel_pcp.production_order_steps where id = $1', [id])).rows[0].status as string;
  const events = async (orderId: string, kind: string) => Number((await pool.query(
    'select count(*) from brsteel_pcp.production_order_events where order_id = $1 and kind = $2', [orderId, kind])).rows[0].count);
  const label = async (id: string) => String((await pool.query('select number from brsteel_pcp.production_orders where id = $1', [id])).rows[0].number).padStart(7, '0');
  const { motherId, children } = await corteFamily(3);
  // O grupo é gravado na ordem dos ids: o primeiro card é válido e o segundo traz a OS de outra OP.
  const [first, second] = [...children].sort((x, y) => (x.id < y.id ? -1 : 1));

  // Tudo ou nada: a primeira parte chegou a ser finalizada dentro da transação, que é desfeita com a recusa da segunda.
  await assert.rejects(kanban.finishMany([{ orderId: first.id, stepId: first.stepId }, { orderId: second.id, stepId: first.stepId }], asAdmin),
    { message: new RegExp(`^OP ${await label(second.id)}: OS não encontrada nesta OP\\. Nada foi gravado\\.$`) });
  assert.equal(await status(first.id), 'produzindo');
  assert.equal(await stepStatus(first.stepId), 'em_execucao');
  assert.equal(await events(first.id, 'finish'), 0);

  // As três partes juntas: cada OS termina sem perda, cada parte vai para Concluído e a mãe conclui com a última.
  await kanban.finishMany(children.map(c => ({ orderId: c.id, stepId: c.stepId })), asAdmin);
  for (const c of children) {
    assert.equal(await status(c.id), 'concluido');
    assert.equal(await stepStatus(c.stepId), 'executada');
    assert.equal(await events(c.id, 'finish'), 1);
    assert.equal(await events(c.id, 'loss'), 0);
  }
  assert.equal(await status(motherId), 'concluido');
  assert.equal(await events(motherId, 'move'), 1);

  await assert.rejects(kanban.finishMany([{ orderId: first.id, stepId: first.stepId }, { orderId: first.id, stepId: first.stepId }], asAdmin), /mais de uma vez/);
});
```

- [ ] **Passo 2: rodar e ver o teste falhar**

```bash
npm run test:postgres > /private/tmp/claude-501/s/742447301000/scratchpad/t7-2-red.log 2>&1; grep -nE "^not ok|kanban.finishMany" /private/tmp/claude-501/s/742447301000/scratchpad/t7-2-red.log
```

Esperado: `not ok` só no teste novo, com `kanban.finishMany is not a function`.

- [ ] **Passo 3: acrescentar `finishMany` ao contrato**

Em `src/server/persistence/pcp-kanban-contract.ts`, logo depois da linha do `finish` na interface `KanbanRepository`:

```ts
  /** Finaliza a OS indicada em cada OP, sem perda e sem observação, numa transação só: uma recusa desfaz o grupo inteiro (chamado nº 7). */
  finishMany(items: { orderId: string; stepId: string }[], actor: BoardActor): Promise<OperationResult<null>>;
```

Em `tests/operations/production-kanban-operations.test.ts`, no repositório falso, troque `finish: write('finish'),`
por `finish: write('finish'), finishMany: write('finishMany'),`.

- [ ] **Passo 4: o corpo do `finish` vira `finishStepOf`; acrescentar `finishMany`**

Em `src/server/persistence/postgres-pcp-kanban.ts`, logo depois da função `writeMove`, acrescente:

```ts
/** Finaliza a OS `stepId` da OP já travada: confere, grava e, se era a última OS, conclui a OP e a mãe de corte (chamados nº 8 e 9). */
async function finishStepOf(client: PoolClient, actor: BoardActor, people: People, order: LoadedOrder, stepId: string, input: FinishInput) {
  const orderId = order.id;
  refuse(finishError(order, stepId, people.kanbanActor, people.teams, input.lossQuantity));
  if (input.lossQuantity > 0) {
    if (!input.lossReasonId) refuse('Informe o motivo da perda.');
    const reason = (await client.query('select 1 from brsteel_pcp.loss_reasons where id = $1 and active', [input.lossReasonId])).rowCount;
    if (!reason) refuse('Motivo de perda não encontrado.');
  }
  const workerId = order.steps.find(s => s.id === stepId)!.workerId;
  // Finalizar uma OS pausada fecha a pausa no mesmo instante.
  await client.query(`update brsteel_pcp.production_order_step_pauses set resumed_at = now(), resumed_by = $2
    where step_id = $1 and resumed_at is null`, [stepId, actor.userId]);
  await client.query(`update brsteel_pcp.production_order_steps set status = 'executada', finished_at = now(), notes = $2 where id = $1`,
    [stepId, input.notes]);
  await event(client, { orderId, stepId, kind: 'finish', workerId, userId: actor.userId, payload: input.notes ? { notes: input.notes } : {} });
  if (input.lossQuantity > 0) {
    await client.query(`insert into brsteel_pcp.production_order_losses (order_id, step_id, quantity, reason_id, notes, created_by)
      values ($1, $2, $3, $4, $5, $6)`, [orderId, stepId, input.lossQuantity, input.lossReasonId, input.notes, actor.userId]);
    await event(client, { orderId, stepId, kind: 'loss', workerId, userId: actor.userId, payload: { quantity: input.lossQuantity, reasonId: input.lossReasonId } });
  }
  // Chamado nº 8: a OS finalizada era a última do roteiro, então a OP vai para Concluído na mesma transação.
  if (finishCompletesOrder(order, stepId)) {
    await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [orderId]);
    await event(client, { orderId, kind: 'move', from: columnOf(order), to: DONE, workerId, userId: actor.userId, payload: { automatic: true } });
    await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });
    await concludeCorteMother(client, order.parentId, actor, workerId);
  } else {
    await client.query('update brsteel_pcp.production_orders set updated_at = now() where id = $1', [orderId]);
  }
  await recordWriteAudit(client, { operation: 'pcp.finishStep', actor, target: { collection: 'pcp.orderSteps', id: stepId } });
}
```

Substitua o método `async finish(orderId: string, stepId: string, input: FinishInput, actor: BoardActor) { … },`
inteiro, da linha `async finish(` até o `},` antes de `async pause(`, por:

```ts
    async finish(orderId: string, stepId: string, input: FinishInput, actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        await finishStepOf(client, actor, people, order, stepId, input);
        return result(null, 'postgres');
      });
    },

    async finishMany(items: { orderId: string; stepId: string }[], actor: BoardActor) {
      return withOperationalWrite(pool, async client => {
        const orders = await loadGroup(client, items.map(i => i.orderId));
        const people = await loadPeople(client, actor);
        const stepOf = new Map(items.map(i => [i.orderId, i.stepId]));
        // Finalizar em grupo é sempre sem perda e sem observação; a parte que teve perda é finalizada sozinha.
        for (const order of orders) {
          await inGroup(order, () => finishStepOf(client, actor, people, order, stepOf.get(order.id)!, { lossQuantity: 0, lossReasonId: null, notes: null }));
        }
        return result(null, 'postgres');
      });
    },
```

- [ ] **Passo 5: rodar e ver o teste passar**

```bash
npm run test:postgres > /private/tmp/claude-501/s/742447301000/scratchpad/t7-2-green.log 2>&1; grep -nE "^not ok|^# (tests|pass|fail)" /private/tmp/claude-501/s/742447301000/scratchpad/t7-2-green.log
```

Esperado:
- o teste novo passa, junto com o da Tarefa 1;
- nenhum `not ok` fora das falhas instáveis listadas;
- passam também os testes do nº 8 e do nº 9 que finalizam OS.

- [ ] **Passo 6: lint, typecheck e testes unitários do Kanban**

```bash
npx eslint src/server/persistence tests/operations/production-kanban-operations.test.ts && npm run typecheck:ci && npx vitest run tests/operations/production-kanban-operations.test.ts tests/operations/pcp-kanban-rules.test.ts
```

Esperado: eslint sem erros, typecheck com 25 de 25, vitest todo verde.

- [ ] **Passo 7: commit**

```bash
git add src/server/persistence/pcp-kanban-contract.ts src/server/persistence/postgres-pcp-kanban.ts tests/postgres/pcp-engineering.integration.ts tests/operations/production-kanban-operations.test.ts
git commit -m "feat(pcp): finalizar partes em grupo no Kanban, tudo ou nada" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 3: operações, rota e serviço

**Arquivos:**
- Modificar: `src/server/operations/production-kanban.ts`
- Modificar: `src/app/api/operations/production-kanban/route.ts`
- Modificar: `src/services/production-kanban-service.ts`
- Teste: `tests/operations/production-kanban-operations.test.ts`

**Interfaces:**
- Consome, das Tarefas 1 e 2: os métodos do contrato `moveMany(orderIds, target, actor, badge)` e
  `finishMany(items, actor)`.
- Produz, para a Tarefa 5:
  - `svc.moveCards(orderIds: string[], target: string, badge: string | null): Promise<BoardSnapshot>`;
  - `svc.finishSteps(items: { orderId: string; stepId: string }[]): Promise<BoardSnapshot>`.

- [ ] **Passo 1: escrever os testes que falham**

Em `tests/operations/production-kanban-operations.test.ts`, faça três mudanças.

Logo depois da linha `const WORKER = …`, acrescente:

```ts
const ORDER2 = '55555555-5555-4555-8555-555555555555';
const STEP2 = '66666666-6666-4666-8666-666666666666';
```

Na lista do `it.each` do primeiro `describe`, depois da linha do `['move', …]`, acrescente:

```ts
    ['moveMany', { orderIds: [ORDER, ORDER2], target: PHASE, badge: 'K-01' }],
    ['finishMany', { items: [{ orderId: ORDER, stepId: STEP }, { orderId: ORDER2, stepId: STEP2 }] }],
```

No fim do arquivo, acrescente:

```ts
describe('Kanban de OPs: ações em grupo (chamado nº 7)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

  it('passar em grupo aceita de 1 a 100 OPs, sem repetir', async () => {
    const { repository, calls } = fakeRepository();
    const ops = createKanbanOperations(repository);
    await expect(ops.moveMany(ctx, { orderIds: [], target: PHASE, badge: 'K-01' })).rejects.toThrow();
    await expect(ops.moveMany(ctx, { orderIds: ids(101), target: PHASE, badge: 'K-01' })).rejects.toThrow();
    await expect(ops.moveMany(ctx, { orderIds: [ORDER, ORDER], target: PHASE, badge: 'K-01' })).rejects.toThrow('mais de uma vez');
    expect(calls).toEqual([]);
    await ops.moveMany(ctx, { orderIds: ids(100), target: PHASE, badge: 'K-01' });
    expect(calls).toEqual(['moveMany', 'board']);
  });

  it('finalizar em grupo aceita de 1 a 100 OPs, sem repetir a OP', async () => {
    const { repository, calls } = fakeRepository();
    const ops = createKanbanOperations(repository);
    await expect(ops.finishMany(ctx, { items: [] })).rejects.toThrow();
    await expect(ops.finishMany(ctx, { items: ids(101).map(orderId => ({ orderId, stepId: STEP })) })).rejects.toThrow();
    await expect(ops.finishMany(ctx, { items: [{ orderId: ORDER, stepId: STEP }, { orderId: ORDER, stepId: STEP2 }] })).rejects.toThrow('mais de uma vez');
    expect(calls).toEqual([]);
  });

  it('sem permissão de gravação, não grava em grupo', async () => {
    const { repository, calls } = fakeRepository();
    const readOnly = { ...ctx, capabilities: ['producao:read'] as AccessContext['capabilities'] };
    await expect(createKanbanOperations(repository).moveMany(readOnly, { orderIds: [ORDER], target: PHASE, badge: 'K-01' })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
```

- [ ] **Passo 2: rodar e ver os testes falharem**

```bash
npx vitest run tests/operations/production-kanban-operations.test.ts
```

Esperado: falham os casos `moveMany` e `finishMany` do `it.each` e os três testes novos, com
`…[action] is not a function` ou `ops.moveMany is not a function`.

- [ ] **Passo 3: operações**

Em `src/server/operations/production-kanban.ts`, depois da linha `const target = z.union([uuid, z.literal('concluido')]);`,
acrescente:

```ts
/** Ação em grupo (chamado nº 7): de 1 a 100 OPs, sem repetir. */
const REPEATED = 'A mesma OP aparece mais de uma vez na lista.';
const orderIds = z.array(uuid).min(1).max(100).refine(v => new Set(v).size === v.length, REPEATED);
const finishItems = z.array(z.object({ orderId: uuid, stepId: uuid }).strict()).min(1).max(100)
  .refine(v => new Set(v.map(i => i.orderId)).size === v.length, REPEATED);
```

Logo depois do método `move` em `createKanbanOperations`, acrescente:

```ts
    async moveMany(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderIds, target, badge: z.string().trim().max(50).nullable().default(null) }).strict().parse(input);
      return freshBoard(ctx, () => repository.moveMany(data.orderIds, data.target, boardActor(ctx), data.badge));
    },
```

Logo depois do método `finish`, acrescente:

```ts
    async finishMany(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ items: finishItems }).strict().parse(input);
      return freshBoard(ctx, () => repository.finishMany(data.items, boardActor(ctx)));
    },
```

- [ ] **Passo 4: rota e serviço**

Em `src/app/api/operations/production-kanban/route.ts`:

- troque `z.enum(['move', 'start', 'finish', 'pause', 'close', 'priority'])` por
  `z.enum(['move', 'moveMany', 'start', 'finish', 'finishMany', 'pause', 'close', 'priority'])`;
- na função `run`, depois de `case 'move': return k.move(ctx, data);`, acrescente
  `case 'moveMany': return k.moveMany(ctx, data);`;
- depois de `case 'finish': return k.finish(ctx, data);`, acrescente `case 'finishMany': return k.finishMany(ctx, data);`.

Em `src/services/production-kanban-service.ts`, depois da linha `export const moveCard = …`, acrescente:

```ts
/** Passa várias partes de uma vez, com um crachá só; uma recusa desfaz o grupo inteiro (chamado nº 7). */
export const moveCards = (orderIds: string[], target: string, badge: string | null) => post('moveMany', { orderIds, target, badge });
/** Finaliza a OS de várias partes de uma vez, sem perda; uma recusa desfaz o grupo inteiro (chamado nº 7). */
export const finishSteps = (items: { orderId: string; stepId: string }[]) => post('finishMany', { items });
```

- [ ] **Passo 5: rodar e ver os testes passarem**

```bash
npx vitest run tests/operations/production-kanban-operations.test.ts
```

Esperado: todos verdes.

- [ ] **Passo 6: lint e typecheck**

```bash
npx eslint src/server/operations/production-kanban.ts src/app/api/operations/production-kanban src/services/production-kanban-service.ts tests/operations/production-kanban-operations.test.ts && npm run typecheck:ci
```

Esperado: eslint sem erros, typecheck com 25 de 25.

- [ ] **Passo 7: commit**

```bash
git add src/server/operations/production-kanban.ts src/app/api/operations/production-kanban/route.ts src/services/production-kanban-service.ts tests/operations/production-kanban-operations.test.ts
git commit -m "feat(pcp): ações em grupo do Kanban na rota e no serviço" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 4: regra pura da seleção

**Arquivos:**
- Criar: `src/app/producao/quadro/board-selection.ts`
- Teste: `tests/operations/board-selection.test.ts` (novo)

**Interfaces:**
- Consome:
  - `DONE` (`'concluido'`), de `@/lib/pcp/kanban-rules`;
  - os tipos `Board`, `BoardCard` e `BoardSnapshot`, de `@/server/persistence/pcp-kanban-contract`.
- Produz, para a Tarefa 5:
  - `GROUP_LIMIT = 100`;
  - `type GroupActions = { selected: string[]; moveTo: string | null; finish: boolean }`;
  - `groupable(board: Board, card: BoardCard): boolean`;
  - `groupActions(board: Board, column: string, selectedIds: readonly string[]): GroupActions`;
  - `selectAll(board: Board, column: string): string[]`;
  - `groupFinishToast(snapshot: BoardSnapshot, ids: readonly string[]): string`.

- [ ] **Passo 1: escrever os testes que falham**

Crie `tests/operations/board-selection.test.ts`:

```ts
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
```

- [ ] **Passo 2: rodar e ver os testes falharem**

```bash
npx vitest run tests/operations/board-selection.test.ts
```

Esperado: falha ao importar `@/app/producao/quadro/board-selection`, porque o arquivo ainda não existe.

- [ ] **Passo 3: implementar**

Crie `src/app/producao/quadro/board-selection.ts`:

```ts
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
```

- [ ] **Passo 4: rodar e ver os testes passarem**

```bash
npx vitest run tests/operations/board-selection.test.ts
```

Esperado: todos verdes.

- [ ] **Passo 5: lint e typecheck**

```bash
npx eslint src/app/producao/quadro tests/operations/board-selection.test.ts && npm run typecheck:ci
```

Esperado: eslint sem erros, typecheck com 25 de 25.

- [ ] **Passo 6: commit**

```bash
git add src/app/producao/quadro/board-selection.ts tests/operations/board-selection.test.ts
git commit -m "feat(pcp): regra da seleção de partes em grupo no quadro" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 5: tela com caixa de seleção, barra e diálogos

**Arquivos:**
- Modificar: `src/app/producao/quadro/BoardClient.tsx`

**Interfaces:**
- Consome:
  - da Tarefa 3, `svc.moveCards(orderIds, target, badge)` e `svc.finishSteps(items)`;
  - da Tarefa 4, `groupable`, `groupActions`, `selectAll` e `groupFinishToast`;
  - do projeto, o componente `Checkbox` de `@/components/ui/checkbox` (props `checked` e `onCheckedChange`).
- Produz: nada que outra tarefa consuma.

O projeto não tem testes de tela. A verificação é lint e typecheck, e a regra dos botões já está testada na Tarefa 4.

- [ ] **Passo 1: imports**

Em `src/app/producao/quadro/BoardClient.tsx`, depois de `import { Button } from '@/components/ui/button';`,
acrescente:

```ts
import { Checkbox } from '@/components/ui/checkbox';
```

Depois de `import { finishToast, newerSnapshot } from './board-snapshot';`, acrescente:

```ts
import { groupActions, groupFinishToast, groupable, selectAll } from './board-selection';
```

- [ ] **Passo 2: caixa de seleção no card**

Troque a assinatura do `CardView`:

```tsx
function CardView({ card, board, busy, act, openFinish, openMove, openClose }: {
  card: BoardCard; board: Board; busy: string | null; act: (key: string, run: () => Promise<BoardSnapshot>, done: string) => void;
  openFinish: (card: BoardCard) => void; openMove: (card: BoardCard) => void; openClose: (card: BoardCard) => void;
}) {
```

por:

```tsx
function CardView({ card, board, busy, act, openFinish, openMove, openClose, selectable, selected, onToggle }: {
  card: BoardCard; board: Board; busy: string | null; act: (key: string, run: () => Promise<BoardSnapshot>, done: string) => void;
  openFinish: (card: BoardCard) => void; openMove: (card: BoardCard) => void; openClose: (card: BoardCard) => void;
  /** Parte de OP com ação de grupo: mostra a caixa de seleção (chamado nº 7). */
  selectable: boolean; selected: boolean; onToggle: () => void;
}) {
```

No topo do card, troque:

```tsx
        <span className="font-mono text-xs font-semibold">{opLabel(card)}{card.iappNumber && <IappLogo className="ml-1.5" />}</span>
```

por:

```tsx
        <span className="flex items-center gap-2">
          {selectable && <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={`Selecionar a OP ${opLabel(card)}`} />}
          <span className="font-mono text-xs font-semibold">{opLabel(card)}{card.iappNumber && <IappLogo className="ml-1.5" />}</span>
        </span>
```

- [ ] **Passo 3: estado e ações da seleção**

No `BoardClient`, logo depois da linha `const [closeReason, setCloseReason] = React.useState('');`, acrescente:

```tsx
  /** Cards marcados para a ação em grupo, numa coluna por vez (chamado nº 7). */
  const [selection, setSelection] = React.useState<{ column: string; ids: string[] }>({ column: '', ids: [] });
  const [groupMoving, setGroupMoving] = React.useState<{ ids: string[]; target: string } | null>(null);
  const [groupFinishing, setGroupFinishing] = React.useState<{ orderId: string; stepId: string }[] | null>(null);
  const clearSelection = () => setSelection({ column: '', ids: [] });
  // Marcar um card de outra coluna começa uma seleção nova.
  const toggle = (card: BoardCard) => setSelection(s => (s.column !== card.column ? { column: card.column, ids: [card.id] }
    : { column: s.column, ids: s.ids.includes(card.id) ? s.ids.filter(id => id !== card.id) : [...s.ids, card.id] }));
```

Logo depois da função `confirmMove`, acrescente:

```tsx
  const openGroupMove = (ids: string[], target: string) => { setBadge(''); setGroupMoving({ ids, target }); };
  const confirmGroupMove = () => {
    if (!groupMoving || !badge.trim()) return;
    const { ids, target } = groupMoving, name = board?.columns.find(c => c.key === target)?.name ?? target;
    // Deu certo ou não, a seleção é limpa: na recusa, a tela recarrega o quadro e o líder marca de novo.
    act('group-move', async () => {
      try { return await svc.moveCards(ids, target, badge.trim()); } finally { setGroupMoving(null); clearSelection(); }
    }, `${ids.length} partes passadas para ${name} e OS iniciadas.`);
  };
  const confirmGroupFinish = () => {
    if (!groupFinishing) return;
    const items = groupFinishing;
    act('group-finish', async () => {
      try { return await svc.finishSteps(items); } finally { setGroupFinishing(null); clearSelection(); }
    }, next => groupFinishToast(next, items.map(i => i.orderId)));
  };
```

- [ ] **Passo 4: barra no topo da coluna**

Troque o bloco das colunas:

```tsx
          {board.columns.map(column => {
            const inColumn = cards.filter(c => c.column === column.key);
            return (
              <div key={column.key} className="flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-muted/40 p-2">
                <div className="flex items-center justify-between px-1 text-sm font-semibold"><span>{column.name}</span><Badge variant="secondary">{inColumn.length}</Badge></div>
                {inColumn.map(card => <CardView key={card.id} card={card} board={board} busy={busy} act={act} openFinish={openFinish} openMove={openMove} openClose={openClose} />)}
              </div>
            );
          })}
```

por:

```tsx
          {board.columns.map(column => {
            const inColumn = cards.filter(c => c.column === column.key);
            // A busca também vale para a seleção: "Selecionar todas" marca só os cards visíveis.
            const visible = { ...board, cards };
            const group = selection.column === column.key ? groupActions(visible, column.key, selection.ids) : null;
            return (
              <div key={column.key} className="flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-muted/40 p-2">
                <div className="flex items-center justify-between px-1 text-sm font-semibold"><span>{column.name}</span><Badge variant="secondary">{inColumn.length}</Badge></div>
                {group && group.selected.length > 0 && (
                  <div className="space-y-1 rounded-md border bg-card p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{group.selected.length} selecionadas</span>
                      <span className="flex gap-2">
                        <button type="button" className="underline" onClick={() => setSelection({ column: column.key, ids: selectAll(visible, column.key) })}>Selecionar todas</button>
                        <button type="button" className="underline" onClick={clearSelection}>Limpar</button>
                      </span>
                    </div>
                    {group.moveTo && (
                      <Button size="sm" className="h-8 w-full" disabled={busy !== null} onClick={() => openGroupMove(group.selected, group.moveTo!)}>
                        <IdCard className="mr-1 h-3 w-3" />Passar {group.selected.length} para {board.columns.find(c => c.key === group.moveTo)?.name}
                      </Button>
                    )}
                    {group.finish && (
                      <Button size="sm" variant="secondary" className="h-8 w-full" disabled={busy !== null}
                        onClick={() => setGroupFinishing(group.selected.map(id => ({ orderId: id, stepId: board.cards.find(c => c.id === id)!.allowed.finishStepId! })))}>
                        <Square className="mr-1 h-3 w-3" />Finalizar {group.selected.length}
                      </Button>
                    )}
                  </div>
                )}
                {inColumn.map(card => (
                  <CardView key={card.id} card={card} board={board} busy={busy} act={act} openFinish={openFinish} openMove={openMove} openClose={openClose}
                    selectable={groupable(board, card)} selected={selection.column === card.column && selection.ids.includes(card.id)} onToggle={() => toggle(card)} />
                ))}
              </div>
            );
          })}
```

- [ ] **Passo 5: diálogos do grupo**

Logo antes do `<Dialog open={closing !== null} …>`, acrescente:

```tsx
      <Dialog open={groupMoving !== null} onOpenChange={o => !o && setGroupMoving(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Passar {groupMoving?.ids.length ?? 0} partes para {groupMoving ? board.columns.find(c => c.key === groupMoving.target)?.name : ''}</DialogTitle></DialogHeader>
          <form className="space-y-2" onSubmit={e => { e.preventDefault(); confirmGroupMove(); }}>
            <Label htmlFor="group-move-badge">Crachá de quem vai executar</Label>
            <Input id="group-move-badge" autoFocus autoComplete="off" placeholder="Bipe ou digite o crachá" value={badge} onChange={e => setBadge(e.target.value)} />
            <p className="text-xs text-muted-foreground">A OS de cada parte começa no nome dessa pessoa. Se alguma parte for recusada, nenhuma passa.</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGroupMoving(null)}>Cancelar</Button>
              <Button type="submit" disabled={busy !== null || !badge.trim()}>{busy === 'group-move' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Passar e iniciar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={groupFinishing !== null} onOpenChange={o => !o && setGroupFinishing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Finalizar a OS de {groupFinishing?.length ?? 0} partes, sem perda?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">A parte que teve perda deve ser finalizada sozinha, com o motivo. Se alguma for recusada, nenhuma é finalizada.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupFinishing(null)}>Cancelar</Button>
            <Button onClick={confirmGroupFinish} disabled={busy !== null}>{busy === 'group-finish' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Finalizar {groupFinishing?.length ?? 0}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
```

- [ ] **Passo 6: lint e typecheck**

```bash
npx eslint src/app/producao/quadro && npm run typecheck:ci
```

Esperado: eslint sem erros, typecheck com 25 de 25 e nenhum diagnóstico em `src/app/producao/quadro`.

- [ ] **Passo 7: commit**

```bash
git add src/app/producao/quadro/BoardClient.tsx
git commit -m "feat(pcp): quadro seleciona partes para passar e finalizar em grupo" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 6 (controlador): verificação e publicação

- [ ] **Passo 1:** rodar as suítes completas: `npm run lint`, `npm run typecheck:ci`, `npm run test:vitest` e
  `npm run test:postgres`.
- [ ] **Passo 2:** revisão final da branch inteira.
- [ ] **Passo 3:** abrir o PR contra `main`. O nº 7 não tem migration.
- [ ] **Passo 4:** com o CI verde e a confirmação do usuário, fazer o merge e conferir o deploy da Vercel.
