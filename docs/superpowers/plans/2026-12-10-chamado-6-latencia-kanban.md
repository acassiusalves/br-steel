# Chamado nº 6: demora para passar o card no Kanban de OPs — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou
> superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para
> acompanhamento.

**Objetivo:** passar um card no Kanban de OPs leva menos de 1 segundo, sem erro no segundo clique e sem o botão antigo
continuar na tela depois do sucesso.

**Arquitetura:** primeiro, medir: cada resposta da rota do Kanban ganha o cabeçalho `Server-Timing` e uma linha de
log. Depois, quatro correções independentes:

1. o "mover" repetido devolve sucesso;
2. as leituras do repositório caem de 14 para 9 consultas no mover e de 15 para 8 no quadro;
3. cada gravação devolve o quadro já atualizado, e a tela fica com a leitura mais nova;
4. a rota do Kanban passa a rodar em São Paulo (`gru1`), junto do banco.

**Stack:** Next.js 15.5 (App Router, rotas Node.js), `pg` 8.23.0 no Supabase PostgreSQL 17 (`sa-east-1`), Firestore
(`nam5`) para sessão e configurações, Vitest 5, `node:test` com PostgreSQL descartável em Docker.

**Contexto:** [diagnóstico dos chamados de 07/12/2026](2026-12-10-chamados-kanban-diagnostico.md), seção "Nº 6".

## Restrições globais

- Node.js 22.13 ou superior na linha 22. Para `npm run test:postgres`, Docker em execução e a porta 55436 livre.
- Nenhuma dependência nova.
- O repositório é público: logs, testes e exemplos não levam nome, e-mail, crachá real nem id de usuário.
- Textos para o usuário em português do Brasil, no tom das mensagens existentes do quadro.
- Preservar a URL `/api/operations/production-kanban` e as ações `move`, `start`, `finish`, `pause`, `close` e
  `priority`. Só a resposta do POST muda: `data: null` vira o quadro atualizado. O único consumidor é
  `src/app/producao/quadro/BoardClient.tsx`.
- `npm run lint` e `npm run typecheck:ci` não podem aumentar as baselines.
- Deploy em produção, leitura de logs da Vercel e mudança de chamado em `/reportes` só com autorização explícita do
  usuário a cada vez.

## Arquivos

| Arquivo | Responsabilidade | Tarefa |
| --- | --- | --- |
| `src/server/operations/server-timing.ts` (novo) | Cronômetro por etapa e texto do `Server-Timing` | 1 |
| `src/server/operations/http.ts` | `operationJson` aceita o cronômetro e põe o cabeçalho | 1 |
| `src/app/api/operations/production-kanban/route.ts` | Mede, registra uma linha de log e roda em `gru1` | 1, 5 |
| `src/lib/pcp/kanban-rules.ts` | Regra pura `repeatedMove` | 2 |
| `src/server/persistence/postgres-pcp-kanban.ts` | Mover idempotente e menos consultas | 2, 3 |
| `src/server/persistence/pcp-kanban-contract.ts` | Tipo `BoardSnapshot` | 4 |
| `src/server/operations/production-kanban.ts` | Cada gravação devolve o quadro | 4 |
| `src/services/production-kanban-service.ts` | O cliente recebe o quadro com `asOf` | 4 |
| `src/app/producao/quadro/board-snapshot.ts` (novo) | Escolhe o quadro mais novo | 4 |
| `src/app/producao/quadro/BoardClient.tsx` | Aplica o quadro devolvido | 4 |
| `src/lib/server-auth.ts`, `src/server/operations/context.ts` | Sessão e configurações lidas em paralelo | 5 |

Testes: `tests/operations/server-timing.test.ts` (novo), `tests/operations/pcp-kanban-rules.test.ts`,
`tests/operations/production-kanban-operations.test.ts` (novo), `tests/operations/board-snapshot.test.ts` (novo),
`tests/operations/context.test.ts` e `tests/postgres/pcp-engineering.integration.ts`.

## Entregas

- **Entrega A (nesta branch, `claude/analise-chamados-reportados-4a9580`):** Tarefa 1, mais o diagnóstico e este
  plano. Depois do merge e do deploy, colete a linha de base num dia de uso da fábrica. Os logs da Vercel duram 1 dia.
- **Entrega B (branch nova a partir de `main`, depois do merge da A):** Tarefas 2 a 5 e a verificação da Tarefa 6.

---

### Tarefa 1: medir o tempo de cada requisição do Kanban

**Arquivos:**
- Criar: `src/server/operations/server-timing.ts`
- Modificar: `src/server/operations/http.ts` (função `operationJson`)
- Modificar: `src/app/api/operations/production-kanban/route.ts` (arquivo inteiro)
- Teste: `tests/operations/server-timing.test.ts`

**Interfaces:**
- Produz: `createServerTimer(now?: () => number): ServerTimer`, com
  `ServerTimer = { measure<T>(name: string, run: () => Promise<T>): Promise<T>; header(): string }`.
- Produz: `operationJson(action: () => Promise<unknown>, timer?: ServerTimer)`. Com o cronômetro, a resposta leva
  `Server-Timing`, no sucesso e no erro.
- Produz: log `[kanban] <ação> <status> <server-timing>` em cada requisição da rota.

- [ ] **Passo 1: escrever o teste que falha**

Criar `tests/operations/server-timing.test.ts`:

```ts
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
```

- [ ] **Passo 2: rodar o teste e ver a falha**

Rodar: `npx vitest run tests/operations/server-timing.test.ts`
Esperado: FALHA. O Vitest não resolve o import de `@/server/operations/server-timing`.

- [ ] **Passo 3: criar o cronômetro**

Criar `src/server/operations/server-timing.ts`:

```ts
/**
 * Cronômetro por etapa de uma requisição. O texto sai no cabeçalho `Server-Timing`, que o navegador mostra na aba
 * Rede, e no log da rota (chamado nº 6, demora para passar card no Kanban).
 */
export type ServerTimer = {
  measure<T>(name: string, run: () => Promise<T>): Promise<T>;
  header(): string;
};

export function createServerTimer(now: () => number = () => performance.now()): ServerTimer {
  const started = now();
  const entries: { name: string; dur: number }[] = [];
  return {
    async measure(name, run) {
      const begin = now();
      try { return await run(); } finally { entries.push({ name, dur: now() - begin }); }
    },
    header() {
      return [...entries, { name: 'total', dur: now() - started }].map(e => `${e.name};dur=${e.dur.toFixed(1)}`).join(', ');
    },
  };
}
```

- [ ] **Passo 4: `operationJson` aceita o cronômetro**

Em `src/server/operations/http.ts`, adicionar o import e trocar a função `operationJson` inteira:

```ts
import type { ServerTimer } from './server-timing';
```

```ts
export async function operationJson(action: () => Promise<unknown>, timer?: ServerTimer) {
  const headers = (): Record<string, string> => ({ 'Cache-Control': 'no-store', ...(timer ? { 'Server-Timing': timer.header() } : {}) });
  try { const value = await action(); return NextResponse.json({ ok: true, ...serialize(value) as object }, { headers: headers() }); }
  catch (error) {
    const known = error instanceof OperationError ? error : error instanceof z.ZodError
      ? new OperationError('INVALID_INPUT', 'Dados inválidos. Confira os campos e tente novamente.')
      : new OperationError('UNAVAILABLE', 'Não foi possível concluir a operação. Tente novamente.', 503);
    return NextResponse.json({ ok: false, code: known.code, error: known.message }, { status: known.status, headers: headers() });
  }
}
```

- [ ] **Passo 5: rodar o teste e ver passar**

Rodar: `npx vitest run tests/operations/server-timing.test.ts`
Esperado: PASSA, 3 testes.

- [ ] **Passo 6: medir a rota do Kanban**

Substituir `src/app/api/operations/production-kanban/route.ts` inteiro:

```ts
import { z } from 'zod';
import type { AccessContext } from '@/server/access/types';
import { requireWebContext } from '@/server/operations/context';
import { operationJson, readOperationBody } from '@/server/operations/http';
import { createServerTimer } from '@/server/operations/server-timing';
import { productionKanban as k } from '@/server/operations/production-kanban';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const body = z.object({ action: z.enum(['move', 'start', 'finish', 'pause', 'close', 'priority']), data: z.unknown() }).strict();
type Action = z.infer<typeof body>['action'];

function run(ctx: AccessContext, action: Action, data: unknown) {
  switch (action) {
    case 'move': return k.move(ctx, data);
    case 'start': return k.start(ctx, data);
    case 'finish': return k.finish(ctx, data);
    case 'pause': return k.pause(ctx, data);
    case 'close': return k.close(ctx, data);
    case 'priority': return k.priority(ctx, data);
  }
}

/** Uma linha por requisição, sem dados pessoais, para comparar o tempo antes e depois das correções do chamado nº 6. */
function logTiming(action: string, response: Response) {
  console.info(`[kanban] ${action} ${response.status} ${response.headers.get('server-timing') ?? ''}`);
}

export async function GET(request: Request) {
  const timer = createServerTimer();
  const response = await operationJson(async () => {
    const ctx = await timer.measure('auth', () => requireWebContext(request));
    return timer.measure('op', () => k.board(ctx));
  }, timer);
  logTiming('board', response);
  return response;
}

export async function POST(request: Request) {
  const timer = createServerTimer();
  let action = 'invalid';
  const response = await operationJson(async () => {
    const ctx = await timer.measure('auth', () => requireWebContext(request));
    const input = body.parse(await readOperationBody(request));
    action = input.action;
    return timer.measure('op', () => run(ctx, input.action, input.data));
  }, timer);
  logTiming(action, response);
  return response;
}
```

- [ ] **Passo 7: conferir tipos e lint dos arquivos tocados**

Rodar: `npx eslint src/server/operations/server-timing.ts src/server/operations/http.ts src/app/api/operations/production-kanban/route.ts tests/operations/server-timing.test.ts && npm run typecheck:ci`
Esperado: sem erro de lint e typecheck dentro da baseline.

- [ ] **Passo 8: commit**

```bash
git add src/server/operations/server-timing.ts src/server/operations/http.ts src/app/api/operations/production-kanban/route.ts tests/operations/server-timing.test.ts
git commit -m "feat(pcp): mede o tempo das requisições do Kanban de OPs" -m "Chamado nº 6. Server-Timing e uma linha de log por requisição, sem dados pessoais." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Passo 9: fechar a Entrega A (com autorização do usuário)**

1. Commitar o diagnóstico e este plano:
   `git add docs/superpowers/plans/2026-12-10-chamados-kanban-diagnostico.md docs/superpowers/plans/2026-12-10-chamado-6-latencia-kanban.md`
   e `git commit -m "docs(pcp): diagnóstico dos chamados do Kanban e plano do nº 6" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"`.
2. Rodar `npm run lint`, `npm run typecheck:ci` e `npm run test:vitest`.
3. Abrir o PR contra `main`, descrevendo:
   - o que mudou;
   - os comandos rodados;
   - que a rota passa a logar uma linha por requisição.
4. Depois do merge e do deploy, no dia de uso da fábrica, ler os logs pelo MCP da Vercel:
   - ferramenta `get_runtime_logs`;
   - `projectId` `prj_nKDQAAfkgJ7DePQsIZy5gMELWuWj` e `teamId` `team_AnjWj22RX6qtosCjGldryHxb`;
   - `query: "[kanban]"`, `since: "6h"`.
5. Anotar a mediana de `total`, `auth` e `op` de `move` e de `board`. Essa é a linha de base da Tarefa 6.

---

### Tarefa 2: o segundo clique no mesmo card não é erro

**Arquivos:**
- Modificar: `src/lib/pcp/kanban-rules.ts` (nova função depois de `moveError`)
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts` (helpers no topo e o método `move`)
- Teste: `tests/operations/pcp-kanban-rules.test.ts`
- Teste: `tests/postgres/pcp-engineering.integration.ts` (teste "Kanban de OPs: líder move…")

**Interfaces:**
- Produz: `repeatedMove(order: KanbanOrder, target: string, executorId: string | null): 'repeat' | 'taken' | null`.
- Produz: `KanbanRepository.move` devolve sucesso sem gravar quando o card já está em `target`, com a mesma pessoa.
  Quando o card entrou na coluna com outra pessoa, recusa com "Este card já está nesta coluna, com outra pessoa."

- [ ] **Passo 1: escrever o teste unitário que falha**

Em `tests/operations/pcp-kanban-rules.test.ts`, incluir `repeatedMove` no import de `@/lib/pcp/kanban-rules` e
acrescentar no fim do arquivo:

```ts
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
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: FALHA com `repeatedMove is not a function` ou erro de import.

- [ ] **Passo 3: implementar a regra**

Em `src/lib/pcp/kanban-rules.ts`, logo depois da função `moveError`:

```ts
/**
 * Pedido para pôr o card na coluna em que ele já está: clique repetido ou tela desatualizada (chamado nº 6).
 * 'repeat': é o mesmo movimento e não há o que gravar. 'taken': o card entrou na coluna com outra pessoa.
 */
export function repeatedMove(order: KanbanOrder, target: string, executorId: string | null): 'repeat' | 'taken' | null {
  if (columnOf(order) !== target) return null;
  if (executorId === null) return 'repeat';
  const started = byPosition(order.steps).find(s => s.phaseId === target && s.status !== 'aberto');
  return started?.workerId === executorId ? 'repeat' : 'taken';
}
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: PASSA, todos os testes do arquivo.

- [ ] **Passo 5: escrever o teste de integração que falha**

Em `tests/postgres/pcp-engineering.integration.ts`, no teste "Kanban de OPs: líder move, membro executa…", fazer três
trocas.

Trocar:

```ts
  await kanban.move(orderId, check.phaseId, asLider);
  c = await card();
  assert.equal(c.column, check.phaseId);
```

por:

```ts
  await kanban.move(orderId, check.phaseId, asLider);
  // Chamado nº 6: o segundo clique no mesmo card não é erro e não grava nada (a lista de eventos no fim confere).
  await kanban.move(orderId, check.phaseId, asLider);
  c = await card();
  assert.equal(c.column, check.phaseId);
```

Trocar:

```ts
  await kanban.move(orderId, dobrar.phaseId, asLider, ' k-02 ');
  c = await card();
```

por:

```ts
  await kanban.move(orderId, dobrar.phaseId, asLider, ' k-02 ');
  await kanban.move(orderId, dobrar.phaseId, asLider, 'K-02');
  await assert.rejects(kanban.move(orderId, dobrar.phaseId, asLider, 'K-01'), /outra pessoa/);
  c = await card();
```

Trocar:

```ts
  await kanban.move(orderId, 'concluido', asLider);
  c = await card();
  assert.equal(c.column, 'concluido');
```

por:

```ts
  await kanban.move(orderId, 'concluido', asLider);
  await kanban.move(orderId, 'concluido', asLider);
  c = await card();
  assert.equal(c.column, 'concluido');
```

A asserção `assert.deepEqual(kinds, ['move', 'start', …])` que vem depois **não muda**: ela prova que as repetições
não gravaram eventos.

- [ ] **Passo 6: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA no teste do Kanban, com "Este card não pode ser movido." ou "Finalize a OS desta fase antes de mover
o card." na primeira repetição.

- [ ] **Passo 7: implementar o mover idempotente**

Em `src/server/persistence/postgres-pcp-kanban.ts`:

1. No import de `@/lib/pcp/kanban-rules`, acrescentar `repeatedMove`.
2. Logo abaixo da constante `refuse`, acrescentar:

```ts
function fail(message: string): never { throw new OperationError('INVALID_INPUT', message); }

/** Crachá bipado → funcionário, com a mesma normalização do cadastro e do login. */
function workerByBadge(workers: Row[], badge: string | null | undefined): Row {
  if (!badge?.trim()) fail('Bipe ou digite o crachá de quem vai executar.');
  const code = normalizeBadge(badge);
  // Antes da migration do formato, um código repetido em maiúsculas e minúsculas ainda pode existir: nesse caso,
  // recusa em vez de escolher uma pessoa por acaso.
  const matches = code ? workers.filter(w => normalizeBadge(String(w.badge)) === code) : [];
  if (matches.length > 1) fail('Este crachá está repetido no cadastro de funcionários. Corrija na Engenharia antes de bipar.');
  return matches[0] ?? fail('Crachá não encontrado.');
}
```

3. No método `move`, trocar o trecho que vai de `const order = await loadOrder(client, orderId, true);` até o fim do
   bloco `if (asksBadge) { … }` (a linha antes de `const from = columnOf(order);`) por:

```ts
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        const asksBadge = target !== DONE && Boolean((await client.query(
          'select asks_badge from brsteel_pcp.production_phases where id = $1', [target])).rows[0]?.asks_badge);
        // Clique repetido ou tela desatualizada (chamado nº 6): o card já está onde o líder pediu, então não há o que gravar.
        if (columnOf(order) === target) {
          const executorId = asksBadge ? String(workerByBadge(people.workers, badge).id) : null;
          if (repeatedMove(order, target, executorId) === 'taken') refuse('Este card já está nesta coluna, com outra pessoa.');
          return result(null, 'postgres');
        }
        refuse(moveError(order, target, people.kanbanActor, people.teams));
        // Na coluna de operação, o card só entra com quem vai executar: o líder bipa o crachá e a OS começa.
        let executor: { workerId: string; stepId: string } | null = null;
        if (asksBadge) {
          const worker = workerByBadge(people.workers, badge);
          const moved: KanbanOrder = { ...order, status: 'produzindo', phaseId: target };
          const step = moved.steps.find(s => s.phaseId === target && s.status === 'aberto') ?? fail('Não há OS para iniciar nesta coluna.');
          refuse(startError(moved, step.id, String(worker.id), people.workerOps.get(String(worker.id)) ?? [], Boolean(worker.active),
            people.kanbanActor, people.teams, true));
          executor = { workerId: String(worker.id), stepId: step.id };
        }
```

O resto do método, de `const from = columnOf(order);` em diante, fica igual.

- [ ] **Passo 8: rodar e ver passar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts && npm run test:postgres`
Esperado: PASSA nas duas suítes.

- [ ] **Passo 9: commit**

```bash
git add src/lib/pcp/kanban-rules.ts src/server/persistence/postgres-pcp-kanban.ts tests/operations/pcp-kanban-rules.test.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "fix(pcp): segundo clique para passar o card não é mais erro" -m "Chamado nº 6. Mover para a coluna em que o card já está, com a mesma pessoa, devolve sucesso sem gravar." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

> **Ajuste na execução (revisões de 10/12/2026):** no movimento repetido, a autorização vem antes de qualquer consulta
> ao crachá, porque o crachá também é login. Recebem a resposta o administrador, o líder da fase de origem
> (`repeatedMoveError`) e quem fez o último movimento desta OP para a mesma coluna. Esse último caso cobre OP importada
> do iApp e fase pulada. Card parado na coluna sem OS iniciada recebe "Este card já está nesta coluna. Inicie a OS pelo
> card."

---

### Tarefa 3: menos viagens ao banco no quadro e nas gravações

**Arquivos:**
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts` (`loadPeople`, `loadOrder` e o início e o retorno de `board`)
- Teste: `tests/postgres/pcp-engineering.integration.ts`

**Interfaces:**
- Consome: o mover idempotente da Tarefa 2 (o comentário "Chamado nº 6: o segundo clique…").
- Produz: `KanbanRepository.board` devolve `asOf` com o instante da leitura no banco (`transaction_timestamp()`), no
  lugar do relógio da função. A Tarefa 4 depende disso.

- [ ] **Passo 1: escrever o teste que falha**

Em `tests/postgres/pcp-engineering.integration.ts`:

1. Trocar `import { Pool } from 'pg';` por `import { Pool, type PoolClient } from 'pg';`.
2. Logo depois da linha `const repo = createPostgresEngineeringRepository(writerPool);`, acrescentar:

```ts
/** Conta as consultas que o repositório manda ao banco: cada uma é uma viagem de ida e volta (chamado nº 6). */
function countingPool() {
  let count = 0;
  const pool = {
    connect: async () => {
      const client = await writerPool.connect();
      return {
        query: (...args: unknown[]) => { count++; return (client.query as (...a: unknown[]) => Promise<unknown>).apply(client, args); },
        release: (error?: boolean | Error) => client.release(error),
      } as unknown as PoolClient;
    },
  } as unknown as Pool;
  return { pool, count: () => count };
}
```

3. No teste do Kanban, trocar:

```ts
  let c = await card();
  assert.equal(c.column, 'a_produzir');
  assert.equal(c.allowed.moveTo, check.phaseId);
  await assert.rejects(kanban.move(orderId, check.phaseId, outsider), /líder/);
  await kanban.move(orderId, check.phaseId, asLider);
  // Chamado nº 6: o segundo clique no mesmo card não é erro e não grava nada (a lista de eventos no fim confere).
```

por:

```ts
  // Chamado nº 6: o banco fica longe da função, então ler o quadro e mover um card cabem em poucas consultas.
  const counted = countingPool();
  const countedKanban = createPostgresKanbanRepository(counted.pool);
  const firstRead = await countedKanban.board(asLider);
  assert.ok(counted.count() <= 8, `ler o quadro fez ${counted.count()} consultas`);
  assert.ok(Date.parse(firstRead.asOf) > 0);
  let c = await card();
  assert.equal(c.column, 'a_produzir');
  assert.equal(c.allowed.moveTo, check.phaseId);
  await assert.rejects(kanban.move(orderId, check.phaseId, outsider), /líder/);
  const beforeMove = counted.count();
  await countedKanban.move(orderId, check.phaseId, asLider);
  assert.ok(counted.count() - beforeMove <= 9, `mover fez ${counted.count() - beforeMove} consultas`);
  assert.ok(Date.parse((await kanban.board(asLider)).asOf) >= Date.parse(firstRead.asOf));
  // Chamado nº 6: o segundo clique no mesmo card não é erro e não grava nada (a lista de eventos no fim confere).
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA com `ler o quadro fez 15 consultas`.

- [ ] **Passo 3: `loadPeople` numa consulta**

Em `src/server/persistence/postgres-pcp-kanban.ts`, substituir a função `loadPeople` inteira:

```ts
/** Tudo o que as regras precisam saber sobre equipes, funcionários e o usuário logado, numa consulta só (chamado nº 6). */
async function loadPeople(db: Queryable, actor: BoardActor) {
  const row = (await db.query(`select
      coalesce((select json_agg(json_build_object('id', w.id, 'name', w.name, 'badge', w.badge, 'active', w.active, 'user_id', w.user_id))
        from brsteel_pcp.workers w), '[]') workers,
      coalesce((select json_agg(json_build_object('leader_id', t.leader_id,
          'member_ids', coalesce((select json_agg(m.worker_id) from brsteel_pcp.work_team_members m where m.team_id = t.id), '[]'),
          'operation_ids', coalesce((select json_agg(o.operation_id) from brsteel_pcp.work_team_operations o where o.team_id = t.id), '[]')))
        from brsteel_pcp.work_teams t where t.status = 'aberto'), '[]') teams,
      coalesce((select json_agg(json_build_object('worker_id', x.worker_id, 'operation_id', x.operation_id))
        from brsteel_pcp.worker_operations x), '[]') worker_ops`)).rows[0] as {
    workers: Row[]; teams: { leader_id: string | null; member_ids: string[]; operation_ids: string[] }[];
    worker_ops: { worker_id: string; operation_id: string }[];
  };
  const workers = row.workers;
  const teams: KanbanTeam[] = row.teams.map(t => ({
    leaderId: t.leader_id ?? null, memberIds: t.member_ids.map(String), operationIds: t.operation_ids.map(String) }));
  const workerOps = new Map<string, string[]>();
  for (const r of row.worker_ops) workerOps.set(String(r.worker_id), [...(workerOps.get(String(r.worker_id)) ?? []), String(r.operation_id)]);
  const me = workers.find(w => w.user_id === actor.userId && w.active);
  const kanbanActor: KanbanActor = { isAdmin: actor.isAdmin, workerId: me ? String(me.id) : null };
  return { workers, teams, workerOps, kanbanActor, me };
}
```

- [ ] **Passo 4: `loadOrder` numa consulta**

1. No import de `@/lib/pcp/kanban-rules`, acrescentar `type StepStatus`.
2. Substituir a função `loadOrder` inteira:

```ts
type OrderStepRow = { id: string; operation_id: string; phase_id: string; position: number; status: StepStatus;
  worker_id: string | null; predecessor_step_id: string | null; paused: boolean };

/** Lê a OP com suas OS no formato das regras, numa consulta só. `lock` trava a OP para a gravação. */
async function loadOrder(db: Queryable, orderId: string, lock: boolean): Promise<KanbanOrder & { id: string }> {
  const order = (await db.query(`select o.status, o.phase_id, o.quantity,
      (select coalesce(sum(quantity), 0) from brsteel_pcp.production_order_losses l where l.order_id = o.id) loss_total,
      coalesce((select json_agg(json_build_object('id', t.id, 'operation_id', t.operation_id, 'phase_id', op.phase_id, 'position', t.position,
          'status', t.status, 'worker_id', t.worker_id, 'predecessor_step_id', t.predecessor_step_id,
          'paused', exists (select 1 from brsteel_pcp.production_order_step_pauses p where p.step_id = t.id and p.resumed_at is null))
          order by t.position)
        from brsteel_pcp.production_order_steps t join brsteel_pcp.production_operations op on op.id = t.operation_id
        where t.order_id = o.id), '[]') steps
    from brsteel_pcp.production_orders o where o.id = $1${lock ? ' for update' : ''}`, [orderId])).rows[0] as Row | undefined;
  if (!order) throw new OperationError('NOT_FOUND', 'OP não encontrada.', 404);
  return {
    id: orderId, status: order.status as KanbanOrder['status'], phaseId: (order.phase_id as string) ?? null,
    quantity: Number(order.quantity), lossTotal: Number(order.loss_total),
    steps: (order.steps as OrderStepRow[]).map(s => ({ id: String(s.id), operationId: String(s.operation_id), phaseId: String(s.phase_id),
      position: Number(s.position), status: s.status, workerId: s.worker_id ?? null, predecessorId: s.predecessor_step_id ?? null,
      paused: Boolean(s.paused) })),
  };
}
```

- [ ] **Passo 5: cadastros do quadro numa consulta, com o instante da leitura**

No método `board`:

1. Trocar a consulta `const phases = (await client.query(\`select p.id, p.name, p.asks_badge … order by l.name, p.position\`)).rows as Row[];`
   (as duas primeiras linhas depois do `begin`) por:

```ts
        // Cadastros que o quadro usa, numa consulta só: cada consulta é uma viagem ao banco (chamado nº 6).
        const ref = (await client.query(`select transaction_timestamp() as_of,
            coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'asks_badge', p.asks_badge) order by l.name, p.position)
              from brsteel_pcp.production_phases p join brsteel_pcp.production_lines l on l.id = p.line_id where l.active), '[]') phases,
            coalesce((select json_agg(json_build_object('id', r.id, 'name', r.name) order by r.name)
              from brsteel_pcp.loss_reasons r where r.active), '[]') reasons,
            coalesce((select json_agg(json_build_object('weekday', w.weekday, 'starts_at', w.starts_at, 'ends_at', w.ends_at))
              from brsteel_pcp.work_periods w), '[]') periods,
            coalesce((select json_agg(h.day::text) from brsteel_pcp.holidays h), '[]') holidays`)).rows[0] as {
          as_of: Date; phases: { id: string; name: string; asks_badge: boolean }[]; reasons: { id: string; name: string }[];
          periods: { weekday: number; starts_at: string; ends_at: string }[]; holidays: string[];
        };
        const phases = ref.phases;
```

2. Trocar as três consultas `const reasons = …`, `const periods: WorkPeriod[] = …` e `const holidays = …` (as quatro
   linhas antes de `const people = await loadPeople(client, actor);`, porque `periods` ocupa duas) por:

```ts
        const reasons = ref.reasons;
        const periods: WorkPeriod[] = ref.periods
          .map(p => ({ weekday: Number(p.weekday), startsAt: String(p.starts_at).slice(0, 5), endsAt: String(p.ends_at).slice(0, 5) }));
        const holidays = new Set(ref.holidays.map(String));
```

3. Trocar `return result(board, 'postgres');` por:

```ts
        // `asOf` é o instante da leitura no banco: a tela compara leituras e gravações pelo mesmo relógio (chamado nº 6).
        return result(board, 'postgres', [], null, ref.as_of.toISOString());
```

As consultas de `orders`, `steps`, `losses` e `pauses` ficam como estão.

- [ ] **Passo 6: rodar e ver passar**

Rodar: `npm run test:postgres`
Esperado: PASSA. O quadro faz 8 consultas e o mover sem crachá faz 9 (`begin`, estado, OP, pessoas, crachá da coluna,
`update`, evento, auditoria, `commit`).

- [ ] **Passo 7: commit**

```bash
git add src/server/persistence/postgres-pcp-kanban.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "perf(pcp): Kanban de OPs lê pessoas, OP e cadastros em menos consultas" -m "Chamado nº 6. Quadro de 15 para 8 consultas; mover de 14 para 9. O quadro informa o instante da leitura no banco." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 4: a gravação devolve o quadro atualizado

**Arquivos:**
- Modificar: `src/server/persistence/pcp-kanban-contract.ts` (novo tipo depois de `Board`)
- Modificar: `src/server/operations/production-kanban.ts` (função `createKanbanOperations`)
- Modificar: `src/services/production-kanban-service.ts` (arquivo inteiro)
- Criar: `src/app/producao/quadro/board-snapshot.ts`
- Modificar: `src/app/producao/quadro/BoardClient.tsx`
- Teste: `tests/operations/production-kanban-operations.test.ts` (novo)
- Teste: `tests/operations/board-snapshot.test.ts` (novo)

**Interfaces:**
- Consome: `asOf` do quadro com o relógio do banco (Tarefa 3).
- Produz: `type BoardSnapshot = { board: Board; asOf: string }`.
- Produz: `newerSnapshot(current: BoardSnapshot | null, next: BoardSnapshot): BoardSnapshot`.
- Produz: as operações `move`, `start`, `finish`, `pause`, `close` e `priority` devolvem
  `OperationResult<Board>`, lido depois da gravação.
- Produz: no serviço, `getBoard()` e as gravações devolvem `Promise<BoardSnapshot>`.

- [ ] **Passo 1: escrever os testes que falham**

Criar `tests/operations/production-kanban-operations.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { createKanbanOperations } from '@/server/operations/production-kanban';
import { result } from '@/server/operations/common';
import { pagePermissions } from '@/lib/permissions';
import type { AccessContext } from '@/server/access/types';
import type { Board, KanbanRepository } from '@/server/persistence/pcp-kanban-contract';

const ctx: AccessContext = {
  actor: { userId: 'u-admin', role: 'Administrador', source: 'web' }, active: true,
  capabilities: ['producao:read', 'producao:write'], permissions: pagePermissions, inactivePages: [],
};
const ORDER = '11111111-1111-4111-8111-111111111111';
const STEP = '22222222-2222-4222-8222-222222222222';
const PHASE = '33333333-3333-4333-8333-333333333333';
const WORKER = '44444444-4444-4444-8444-444444444444';
const READ_AT = '2026-12-10T12:00:00.000Z';

function fakeRepository() {
  const calls: string[] = [];
  const write = (name: string) => async () => { calls.push(name); return result(null, 'postgres'); };
  const repository: KanbanRepository = {
    board: async () => { calls.push('board'); return result<Board>({ columns: [], cards: [], lossReasons: [], actorWorker: null }, 'postgres', [], null, READ_AT); },
    move: write('move'), start: write('start'), finish: write('finish'), pause: write('pause'), resume: write('resume'),
    close: write('close'), setPriority: write('setPriority'),
  };
  return { repository, calls };
}

describe('Kanban de OPs: cada gravação devolve o quadro atualizado (chamado nº 6)', () => {
  it.each([
    ['move', { orderId: ORDER, target: PHASE, badge: 'K-01' }],
    ['start', { orderId: ORDER, stepId: STEP, workerId: WORKER }],
    ['finish', { orderId: ORDER, stepId: STEP, finish: { lossQuantity: 0, lossReasonId: null, notes: null } }],
    ['pause', { orderId: ORDER, stepId: STEP, pause: true }],
    ['close', { orderId: ORDER }],
    ['priority', { orderId: ORDER, urgent: true }],
  ] as const)('%s grava e depois lê o quadro', async (action, input) => {
    const { repository, calls } = fakeRepository();
    const response = await createKanbanOperations(repository)[action](ctx, input);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe('board');
    expect(response.asOf).toBe(READ_AT);
  });

  it('não lê o quadro quando a gravação é recusada', async () => {
    const { repository, calls } = fakeRepository();
    repository.move = async () => { calls.push('move'); throw new Error('Recusado.'); };
    await expect(createKanbanOperations(repository).move(ctx, { orderId: ORDER, target: PHASE, badge: null })).rejects.toThrow('Recusado.');
    expect(calls).toEqual(['move']);
  });
});
```

Criar `tests/operations/board-snapshot.test.ts`:

```ts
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
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/production-kanban-operations.test.ts tests/operations/board-snapshot.test.ts`
Esperado: FALHA. Em `production-kanban-operations`, `calls` tem tamanho 1. Em `board-snapshot`, o módulo não existe.

- [ ] **Passo 3: tipo do quadro com o instante da leitura**

Em `src/server/persistence/pcp-kanban-contract.ts`, logo depois do tipo `Board`:

```ts
/** Quadro com o instante da leitura no banco: a tela fica sempre com o mais novo (chamado nº 6). */
export type BoardSnapshot = { board: Board; asOf: string };
```

- [ ] **Passo 4: as operações devolvem o quadro depois de gravar**

Em `src/server/operations/production-kanban.ts`, substituir a função `createKanbanOperations` inteira:

```ts
export function createKanbanOperations(repository: KanbanRepository) {
  /** Depois da gravação, o quadro já atualizado: a tela não espera outra leitura nem mostra o botão antigo (chamado nº 6). */
  const freshBoard = async (ctx: AccessContext, write: Promise<unknown>) => { await write; return repository.board(boardActor(ctx)); };
  return {
    async board(ctx: AccessContext) {
      requireOperation(ctx, 'producao:read', BOARD_PAGE);
      return repository.board(boardActor(ctx));
    },
    async move(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, target, badge: z.string().trim().max(50).nullable().default(null) }).strict().parse(input);
      return freshBoard(ctx, repository.move(data.orderId, data.target, boardActor(ctx), data.badge));
    },
    async start(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, stepId: uuid, workerId: uuid }).strict().parse(input);
      return freshBoard(ctx, repository.start(data.orderId, data.stepId, data.workerId, boardActor(ctx)));
    },
    async finish(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, stepId: uuid, finish: finishSchema }).strict().parse(input);
      return freshBoard(ctx, repository.finish(data.orderId, data.stepId, data.finish, boardActor(ctx)));
    },
    async pause(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, stepId: uuid, pause: z.boolean() }).strict().parse(input);
      return freshBoard(ctx, data.pause ? repository.pause(data.orderId, data.stepId, boardActor(ctx)) : repository.resume(data.orderId, data.stepId, boardActor(ctx)));
    },
    async close(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid }).strict().parse(input);
      return freshBoard(ctx, repository.close(data.orderId, boardActor(ctx)));
    },
    async priority(ctx: AccessContext, input: unknown) {
      requireOperation(ctx, 'producao:write', BOARD_PAGE);
      const data = z.object({ orderId: uuid, urgent: z.boolean() }).strict().parse(input);
      return freshBoard(ctx, repository.setPriority(data.orderId, data.urgent, boardActor(ctx)));
    },
  };
}
```

- [ ] **Passo 5: escolher o quadro mais novo**

Criar `src/app/producao/quadro/board-snapshot.ts`:

```ts
import type { BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';

/**
 * Leitura e gravação podem chegar fora de ordem. Fica o quadro lido por último no banco, para o card não voltar a
 * mostrar o botão antigo depois de passar de fase (chamado nº 6). No empate, vale o que chegou por último.
 */
export function newerSnapshot(current: BoardSnapshot | null, next: BoardSnapshot): BoardSnapshot {
  return current && Date.parse(current.asOf) > Date.parse(next.asOf) ? current : next;
}
```

- [ ] **Passo 6: rodar os testes novos e ver passar**

Rodar: `npx vitest run tests/operations/production-kanban-operations.test.ts tests/operations/board-snapshot.test.ts`
Esperado: PASSA, 9 testes.

- [ ] **Passo 7: o serviço devolve o quadro com o instante da leitura**

Substituir `src/services/production-kanban-service.ts` inteiro:

```ts
import { fetchOperation, notifyOperationsChanged } from '@/lib/operation-client';
import type { Board, BoardSnapshot, FinishInput } from '@/server/persistence/pcp-kanban-contract';

const path = '/api/operations/production-kanban';

async function snapshot(init?: RequestInit): Promise<BoardSnapshot> {
  const result = await fetchOperation<Board>(path, init);
  return { board: result.data, asOf: result.asOf };
}

/**
 * A gravação devolve o quadro já atualizado (chamado nº 6). Recusada, a tela provavelmente estava desatualizada:
 * a assinatura do quadro é avisada para recarregar.
 */
async function post(action: string, data: unknown): Promise<BoardSnapshot> {
  try {
    return await snapshot({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, data }) });
  } catch (error) {
    notifyOperationsChanged();
    throw error;
  }
}

export const getBoard = () => snapshot();
export const moveCard = (orderId: string, target: string, badge: string | null = null) => post('move', { orderId, target, badge });
export const startStep = (orderId: string, stepId: string, workerId: string) => post('start', { orderId, stepId, workerId });
export const pauseStep = (orderId: string, stepId: string, pause: boolean) => post('pause', { orderId, stepId, pause });
export const closeOrder = (orderId: string) => post('close', { orderId });
export const setUrgent = (orderId: string, urgent: boolean) => post('priority', { orderId, urgent });
export const finishStep = (orderId: string, stepId: string, finish: FinishInput) => post('finish', { orderId, stepId, finish });
```

- [ ] **Passo 8: a tela aplica o quadro devolvido**

Em `src/app/producao/quadro/BoardClient.tsx`:

1. Trocar `import type { Board, BoardCard } from '@/server/persistence/pcp-kanban-contract';` por:

```ts
import type { Board, BoardCard, BoardSnapshot } from '@/server/persistence/pcp-kanban-contract';
import { newerSnapshot } from './board-snapshot';
```

2. Na assinatura de `CardView`, trocar `act: (key: string, run: () => Promise<void>, done: string) => void;` por
   `act: (key: string, run: () => Promise<BoardSnapshot>, done: string) => void;`.
3. Trocar `const [board, setBoard] = React.useState<Board | null>(null);` por:

```ts
  const [snapshot, setSnapshot] = React.useState<BoardSnapshot | null>(null);
  const board = snapshot?.board ?? null;
  const apply = React.useCallback((next: BoardSnapshot) => setSnapshot(current => newerSnapshot(current, next)), []);
```

4. Trocar a linha `React.useEffect(() => subscribeOperation(svc.getBoard, b => { setBoard(b); setError(null); }, e => setError(e.message)), []);` por:

```ts
  React.useEffect(() => subscribeOperation(svc.getBoard, s => { apply(s); setError(null); }, e => setError(e.message)), [apply]);
```

5. Trocar o começo de `act`:

```ts
  const act = (key: string, run: () => Promise<void>, done: string) => {
    setBusy(key);
    run().then(() => toast({ title: done }))
```

por:

```ts
  const act = (key: string, run: () => Promise<BoardSnapshot>, done: string) => {
    setBusy(key);
    run().then(next => { apply(next); toast({ title: done }); })
```

6. Nas três funções de confirmação, devolver o quadro:
   - em `confirmMove`: `async () => { const next = await svc.moveCard(card.id, target, badge.trim()); setMoving(null); return next; }`;
   - em `confirmClose`: `async () => { const next = await svc.closeOrder(card.id); setClosing(null); return next; }`;
   - em `confirmFinish`, dentro de `act`:

```ts
    act(`finish-${card.id}`, async () => {
      const next = await svc.finishStep(card.id, card.allowed.finishStepId!, { lossQuantity: Number(loss.quantity) || 0, lossReasonId: loss.reasonId || null, notes: loss.notes.trim() || null });
      setFinishing(null);
      return next;
    }, 'OS finalizada.');
```

As chamadas diretas em `CardView` (`() => svc.startStep(…)`, `() => svc.pauseStep(…)`, `() => svc.moveCard(…)` e
`() => svc.setUrgent(…)`) já devolvem `Promise<BoardSnapshot>` e não mudam.

- [ ] **Passo 9: conferir tipos, lint e a suíte de operações**

Rodar: `npx eslint src/app/producao/quadro src/services/production-kanban-service.ts src/server/operations/production-kanban.ts src/server/persistence/pcp-kanban-contract.ts tests/operations && npm run typecheck:ci`
Esperado: sem erro novo de lint e typecheck dentro da baseline.

- [ ] **Passo 10: commit**

```bash
git add src/server/persistence/pcp-kanban-contract.ts src/server/operations/production-kanban.ts src/services/production-kanban-service.ts src/app/producao/quadro/board-snapshot.ts src/app/producao/quadro/BoardClient.tsx tests/operations/production-kanban-operations.test.ts tests/operations/board-snapshot.test.ts
git commit -m "fix(pcp): card passa de fase na tela assim que a gravação termina" -m "Chamado nº 6. Cada gravação devolve o quadro atualizado; a tela fica com a leitura mais nova do banco e não mostra mais o botão antigo." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 5: a rota do Kanban roda junto do banco

**Arquivos:**
- Modificar: `src/app/api/operations/production-kanban/route.ts` (configuração da rota)
- Modificar: `src/lib/server-auth.ts` (`getSessionFromRequest` e novo `sessionTokenFromRequest`)
- Modificar: `src/server/operations/context.ts` (`requireWebContext`)
- Teste: `tests/operations/context.test.ts`

**Interfaces:**
- Produz: `sessionTokenFromRequest(request: Request): string | null`.
- Produz: `requireWebContext` confere a assinatura antes de ler o Firestore e faz as duas leituras em paralelo.
- Produz: rota em `gru1` (São Paulo, a mesma região AWS do banco, `sa-east-1`).

**Por quê:** a função roda em `iad1` (Washington), e o banco fica em São Paulo. O Firestore (`nam5`) fica nos EUA e
atende a sessão em toda requisição. Por isso, só a rota do Kanban muda de região. As duas leituras do Firestore saem
juntas, para pagar uma viagem longa em vez de duas.

- [ ] **Passo 1: escrever o teste que falha**

Em `tests/operations/context.test.ts`, acrescentar no fim:

```ts
it('recusa sessão forjada antes de ler o Firestore e continua lendo papel e configurações a cada pedido', async () => {
  await expect(requireWebContext(new Request('http://localhost/api/operations/production-kanban', { headers: { cookie: 'brsteel_session=forjado.assinatura' } })))
    .rejects.toMatchObject({ status: 401 });
  await adminDb.collection('appSettings').doc('general').set({ inactivePages: ['/producao/quadro'] });
  const request = new Request('http://localhost/api/operations/production-kanban', { headers: { cookie: `brsteel_session=${createSessionToken(user)}` } });
  const context = await requireWebContext(request);
  expect(context.inactivePages).toEqual(['/producao/quadro']);
  expect(context.actor.role).toBe('Vendedor');
});

it('lê o token do cookie da requisição', () => {
  expect(sessionTokenFromRequest(new Request('http://localhost/', { headers: { cookie: 'outro=1; brsteel_session=abc%2Edef' } }))).toBe('abc.def');
  expect(sessionTokenFromRequest(new Request('http://localhost/'))).toBeNull();
  expect(sessionTokenFromRequest(new Request('http://localhost/', { headers: { cookie: 'brsteel_session=%E0%A4%A' } }))).toBeNull();
});
```

Trocar o import `import { createSessionToken, hashPassword } from '@/lib/server-auth';` por
`import { createSessionToken, hashPassword, sessionTokenFromRequest } from '@/lib/server-auth';`.

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `firebase emulators:exec --only firestore --project demo-brsteel-auth --config firebase.test.json 'npx --no-install vitest run tests/operations/context.test.ts'`
Esperado: FALHA. `sessionTokenFromRequest` não existe.

- [ ] **Passo 3: extrair o token do cookie**

Em `src/lib/server-auth.ts`, substituir a função `getSessionFromRequest` inteira:

```ts
export function sessionTokenFromRequest(request: Request): string | null {
  const cookie = (request.headers.get('cookie') || '').split(';').map(p => p.trim())
    .find(p => p.startsWith(`${AUTH_COOKIE_NAME}=`));
  if (!cookie) return null;
  try { return decodeURIComponent(cookie.slice(AUTH_COOKIE_NAME.length + 1)); } catch { return null; }
}
export async function getSessionFromRequest(request: Request) {
  const token = sessionTokenFromRequest(request);
  return token ? getSessionFromToken(token) : null;
}
```

- [ ] **Passo 4: sessão e configurações em paralelo**

Em `src/server/operations/context.ts`:

1. Trocar o import de `@/lib/server-auth` por:

```ts
import { AUTH_COOKIE_NAME, getSessionFromToken, loadAppAccessSettings, sessionTokenFromRequest, verifySessionToken } from '@/lib/server-auth';
```

2. Substituir as duas primeiras linhas do corpo de `requireWebContext` (`const session = …` e o `if (!session) …`) e o
   `return` por:

```ts
  const token = request ? sessionTokenFromRequest(request) : (await cookies()).get(AUTH_COOKIE_NAME)?.value ?? null;
  // A assinatura é conferida antes de qualquer leitura: pedido sem sessão válida não custa leitura no Firestore.
  if (!verifySessionToken(token)) throw new OperationError('UNAUTHORIZED', 'Sessão expirada. Faça login novamente.', 401);
  // Sessão e configurações de acesso moram no Firestore, nos EUA: as duas leituras saem juntas (chamado nº 6).
  const [session, settings] = await Promise.all([getSessionFromToken(token), loadAppAccessSettings()]);
  if (!session) throw new OperationError('UNAUTHORIZED', 'Sessão expirada. Faça login novamente.', 401);
  if (session.user.mustChangePassword) throw new OperationError('PASSWORD_CHANGE_REQUIRED', 'Cadastre uma senha pessoal para continuar.', 403);
  return { ...settings, actor: { userId: session.user.id, role: session.user.role, source: 'web', name: session.user.name, email: session.user.email },
    active: session.user.active !== false, mustChangePassword: session.user.mustChangePassword, capabilities: mcpCapabilities.map(item => item.key) };
```

- [ ] **Passo 5: rodar e ver passar**

Rodar: `firebase emulators:exec --only firestore --project demo-brsteel-auth --config firebase.test.json 'npx --no-install vitest run tests/operations/context.test.ts tests/operations/http.test.ts tests/access'`
Esperado: PASSA, inclusive os testes antigos de sessão, papel e página inativa.

- [ ] **Passo 6: a rota roda em São Paulo**

Em `src/app/api/operations/production-kanban/route.ts`, logo depois de `export const dynamic = 'force-dynamic';`:

```ts
/**
 * O Kanban faz várias consultas em sequência ao PostgreSQL, que fica em São Paulo (sa-east-1). Rodar a função na
 * mesma região corta a viagem de cada consulta (chamado nº 6). A sessão ainda vem do Firestore nos EUA, numa leitura só.
 */
export const preferredRegion = 'gru1';
```

- [ ] **Passo 7: conferir tipos e lint**

Rodar: `npx eslint src/app/api/operations/production-kanban/route.ts src/lib/server-auth.ts src/server/operations/context.ts tests/operations/context.test.ts && npm run typecheck:ci`
Esperado: sem erro novo.

- [ ] **Passo 8: commit**

```bash
git add src/app/api/operations/production-kanban/route.ts src/lib/server-auth.ts src/server/operations/context.ts tests/operations/context.test.ts
git commit -m "perf(pcp): rota do Kanban roda em São Paulo, junto do banco" -m "Chamado nº 6. preferredRegion gru1 na rota do Kanban; sessão e configurações lidas em paralelo, depois de conferir a assinatura." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 6: verificar, publicar e comparar com a linha de base

**Arquivos:** nenhum novo. Só a verificação e o PR da Entrega B.

- [ ] **Passo 1: suítes completas**

Rodar, um de cada vez: `npm run lint`, `npm run typecheck:ci`, `npm run test:vitest` e `npm run test:postgres`.
Esperado: tudo passa, sem aumento de baseline.

- [ ] **Passo 2: PR da Entrega B**

Abrir o PR contra `main` com:

- o que mudou, tarefa por tarefa;
- os comandos rodados e os resultados;
- os efeitos:
  - a resposta do POST do Kanban passa a trazer o quadro;
  - a rota roda em `gru1`;
  - `requireWebContext` lê sessão e configurações em paralelo, e isso vale para todas as rotas de operação;
- a linha de base da Entrega A.

Terminar a descrição com `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

- [ ] **Passo 3: depois do merge e do deploy (com autorização do usuário), confirmar a região**

Rodar: `curl -s -o /dev/null -D - https://br-steel.vercel.app/api/operations/production-kanban | grep -i x-vercel-id`
Esperado: o segundo segmento de `x-vercel-id` é `gru1`. O primeiro é o ponto de entrada mais próximo de quem fez o pedido; o segundo é a região da função. Exemplo: `gru1::gru1::…`. Se o segundo segmento ainda for `iad1`, a Vercel não aplicou `preferredRegion` a esta função. Nesse caso:

1. Remover a linha `export const preferredRegion = 'gru1';` e o comentário dela.
2. Acrescentar ao `vercel.json`, no mesmo nível de `crons`:

```json
  "functions": {
    "src/app/api/operations/production-kanban/route.ts": { "regions": ["gru1"] }
  }
```

3. Commitar com `perf(pcp): fixa a região da rota do Kanban no vercel.json`, publicar e repetir o `curl`.

- [ ] **Passo 4: comparar com a linha de base (com autorização do usuário)**

No dia de uso da fábrica, ler `get_runtime_logs` com os mesmos filtros da Tarefa 1 (`query: "[kanban]"`).

**Metas, pela mediana de `total`:**

- `move` abaixo de 800 ms;
- `board` abaixo de 600 ms;
- nenhum 400 em sequência de cliques no mesmo card.

Se a meta não for atingida, olhar `auth` e `op` antes de mudar qualquer coisa, e voltar ao diagnóstico.

- [ ] **Passo 5: fechar o chamado**

1. Confirmar com o administrador que passar card ficou rápido.
2. Pedir ao usuário que conclua o chamado nº 6 em `/reportes`. A mudança de situação é dele.
