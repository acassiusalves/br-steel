# Chamado nº 9: OP-mãe de corte conclui com as partes, e encerrar OP a qualquer momento — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou
> superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para
> acompanhamento.

**Objetivo:** fazer três coisas. A OP-mãe de corte passa a concluir sozinha quando não sobra parte aberta e ao menos
uma foi concluída. O administrador passa a poder encerrar qualquer OP do quadro, com motivo, e as partes abertas saem
junto. E o script de correção ganha um critério para as mães paradas.

**Arquitetura:** a regra pura fica em `src/lib/pcp/kanban-rules.ts`: `isCorteMother`, `corteMotherCompletes`, a
recusa em `moveError` e o novo `closeError`. O repositório PostgreSQL ganha o helper `concludeCorteMother`, chamado na
mesma transação de toda saída de parte do quadro, e passa a gravar `close` com motivo. O quadro mostra o andamento das
partes. O script de correção do chamado nº 8 ganha um segundo critério.

**Stack:** Next.js 15.5 e React no cliente; `pg` 8.23.0 no PostgreSQL 17 (Supabase). Testes com Vitest 5 e
`node:test`, sobre PostgreSQL descartável em Docker.

**Contexto:**

- O [desenho aprovado](../specs/2026-12-10-chamado-9-maes-corte-design.md).
- A branch `claude/chamado-9-maes-corte` foi criada sobre `claude/chamado-8-concluir-op`. Ela já tem:
  - a conclusão automática da última OS (`finishCompletesOrder`);
  - a gravação que devolve o quadro;
  - o script `scripts/pcp-concluir-ops-finalizadas.ts`.

## Restrições globais

- Node.js 22.13 ou superior na linha 22.
- Para `npm run test:postgres`: Docker em execução e a porta 55436 livre.
- Para `npm run test:vitest`: Java 21 no PATH, com `PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH"`.
- Nenhuma dependência nova.
- O repositório é público: logs, testes e exemplos não levam nome, e-mail, crachá real nem id de usuário.
- Os textos para o usuário seguem em português do Brasil, no tom das mensagens do quadro.
- O SQL da correção só é aplicado em produção com autorização explícita do usuário. O script nunca lê nem grava
  banco.
- `npm run lint` e `npm run typecheck:ci` não podem aumentar as baselines.
- Falhas instáveis conhecidas no PostgreSQL, sob carga, sem relação com este trabalho:
  - timeout de conexão;
  - "could not serialize access";
  - `operational-write.integration.ts:545`;
  - `operational.integration.ts:170`.

  Se só elas falharem, rode de novo uma vez e registre.

## Arquivos

| Arquivo | Responsabilidade | Tarefa |
| --- | --- | --- |
| `src/lib/pcp/kanban-rules.ts` | `PartsCount`, `isCorteMother`, `corteMotherCompletes`, `moveError` e `closeError` | 1 |
| `src/server/persistence/postgres-pcp-kanban.ts` | Partes em `loadOrder` e em `board`, `concludeCorteMother` e `close` com motivo | 2, 3 |
| `src/server/persistence/pcp-kanban-contract.ts` | `BoardCard.parts` e `close(…, reason)` | 2, 3 |
| `src/server/operations/production-kanban.ts` | Validação do motivo | 3 |
| `src/services/production-kanban-service.ts` | `closeOrder(orderId, reason)` | 3 |
| `src/app/producao/quadro/BoardClient.tsx` | "Encerrar OP" com motivo e andamento das partes | 4 |
| `scripts/pcp-concluir-ops-finalizadas.ts` e `scripts/README.md` | Critério das mães de corte | 5 |

Testes:

- `tests/operations/pcp-kanban-rules.test.ts`;
- `tests/operations/production-kanban-operations.test.ts`;
- `tests/postgres/pcp-engineering.integration.ts`.

---

### Tarefa 1: regras da mãe de corte e do encerrar

**Arquivos:**
- Modificar: `src/lib/pcp/kanban-rules.ts`. Muda o comentário do cabeçalho, o tipo `KanbanOrder`, duas funções novas,
  `moveError` e `closeError`.
- Teste: `tests/operations/pcp-kanban-rules.test.ts`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`, só uma expressão regular no cenário de excluir.

**Interfaces:**
- Produz: `type PartsCount = { total: number; open: number; concluded: number }`.
- Produz: `KanbanOrder.kind?: 'semanal' | 'corte'` e `KanbanOrder.parts?: PartsCount`.
- Produz: `isCorteMother(order: KanbanOrder): boolean`.
- Produz: `corteMotherCompletes(parts: PartsCount): boolean`.
- Produz: `closeError`, com as mensagens "Só o administrador encerra OP." e "Só dá para encerrar OP que está no
  quadro.".

- [ ] **Passo 1: escrever o teste que falha**

Em `tests/operations/pcp-kanban-rules.test.ts`:

1. Inclua `corteMotherCompletes` e `isCorteMother` no import de `@/lib/pcp/kanban-rules`.
2. Troque o bloco inteiro `describe('excluir OP', () => { … });` por:

```ts
describe('encerrar OP (chamado nº 9)', () => {
  it('só o administrador, em qualquer coluna do quadro, mesmo com OS iniciada', () => {
    expect(closeError(order(), admin)).toBeNull();
    expect(closeError(order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]), admin)).toBeNull();
    expect(closeError(order(), lider)).toMatch(/administrador/);
    expect(closeError(order({ status: 'concluido', phaseId: null }), admin)).toMatch(/no quadro/);
    expect(closeError(order({ status: 'encerrado' }), admin)).toMatch(/no quadro/);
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
```

3. Em `tests/postgres/pcp-engineering.integration.ts`, no cenário que começa com o comentário
   `// Excluir: só o administrador, só em "A produzir"; a OP vira "encerrado" e sai do quadro.`:
   - troque esse comentário por
     `// Encerrar: só o administrador, só OP no quadro; a OP vira "encerrado" e sai do quadro (chamado nº 9).`;
   - troque `await assert.rejects(kanban.close(orderId, asAdmin), /A produzir/);` por
     `await assert.rejects(kanban.close(orderId, asAdmin), /no quadro/);`.

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: FALHA. Ou `isCorteMother is not a function`, ou as mensagens de `closeError` não conferem.

- [ ] **Passo 3: implementar as regras**

Em `src/lib/pcp/kanban-rules.ts`:

1. Troque o comentário de cabeçalho do arquivo inteiro por:

```ts
/**
 * Regras do Kanban de OPs, sem acesso a banco. Seguem o que foi mostrado no iApp na reunião de
 * 10/11/2026: o card só avança quando a OS da fase terminou; só o líder da fase passa o card adiante
 * (é a conferência de quantidade e qualidade); só quem iniciou a OS a finaliza. Exceções: ao finalizar a
 * última OS do roteiro, a OP vai sozinha para Concluído (chamado nº 8); a OP-mãe de corte não anda pelo
 * quadro e conclui quando as partes terminam (chamado nº 9).
 */
```

2. Troque o tipo `KanbanOrder` por:

```ts
export type KanbanOrder = {
  status: 'a_produzir' | 'produzindo' | 'concluido' | 'suspenso' | 'encerrado';
  phaseId: string | null; quantity: number; lossTotal: number; steps: KanbanStep[];
  /** Tipo da OP e contagem das partes para o corte (chamado nº 9). Em OP sem partes, `total` é 0. */
  kind?: 'semanal' | 'corte';
  parts?: PartsCount;
};
/** Partes de uma OP. Abertas são as que ainda estão em "A produzir", em produção ou suspensas. */
export type PartsCount = { total: number; open: number; concluded: number };
```

3. Logo antes da função `moveError`, acrescente:

```ts
/** OP-mãe de corte: o pulmão de peças cortadas. Só as partes passam pelo Corte; a mãe não anda pelo quadro (chamado nº 9). */
export function isCorteMother(order: KanbanOrder): boolean {
  return order.kind === 'corte' && (order.parts?.total ?? 0) > 0;
}

/** A OP-mãe de corte conclui quando não sobra parte aberta e ao menos uma parte foi concluída (chamado nº 9). */
export function corteMotherCompletes(parts: PartsCount): boolean {
  return parts.total > 0 && parts.open === 0 && parts.concluded > 0;
}
```

4. Em `moveError`, como primeira linha do corpo, antes de `const next = nextColumn(order);`, acrescente:

```ts
  if (isCorteMother(order)) return 'A OP-mãe de corte vai sozinha para Concluído quando as partes terminam.';
```

5. Troque a função `closeError` inteira, com o comentário acima dela, por:

```ts
/** Encerrar a OP: só o administrador, em qualquer coluna do quadro, mesmo com OS iniciada (chamado nº 9). */
export function closeError(order: KanbanOrder, actor: KanbanActor): string | null {
  if (!actor.isAdmin) return 'Só o administrador encerra OP.';
  if (order.status !== 'a_produzir' && order.status !== 'produzindo') return 'Só dá para encerrar OP que está no quadro.';
  return null;
}
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts && npm run test:postgres`
Esperado: PASSA nas duas suítes.

- [ ] **Passo 5: lint, tipos e commit**

Rodar: `npx eslint src/lib/pcp/kanban-rules.ts tests/operations/pcp-kanban-rules.test.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: sem erro novo. A baseline é de 25 diagnósticos, para um limite de 25.

```bash
git add src/lib/pcp/kanban-rules.ts tests/operations/pcp-kanban-rules.test.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): regras da OP-mãe de corte e do encerrar OP" -m "Chamado nº 9. A mãe de corte não anda pelo quadro e conclui quando as partes terminam; o administrador encerra OP em qualquer coluna do quadro." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 2: a OP-mãe de corte conclui quando a última parte sai do quadro

**Arquivos:**
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts`. Mudam os imports, `loadOrder`, a consulta e a
  montagem do `board`, e o `finish` e o `move`. Entra um helper novo.
- Modificar: `src/server/persistence/pcp-kanban-contract.ts`, para incluir `BoardCard.parts`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`. O helper `corteFamily` entra no topo, e um teste novo entra
  no fim.

**Interfaces:**
- Consome: `PartsCount`, `isCorteMother` e `corteMotherCompletes` (Tarefa 1).
- Produz: `loadOrder(...)`, que passa a devolver
  `KanbanOrder & { id: string; parentId: string | null }`, com `kind` e `parts` preenchidos.
- Produz: `concludeCorteMother(client, parentId, actor, workerId)`, interno ao repositório.
- Produz: `BoardCard.parts: { total: number; open: number; concluded: number } | null`.
- Produz: o helper de teste `corteFamily(parts: number): Promise<{ motherId: string; children: { id: string; stepId: string }[] }>`.

- [ ] **Passo 1: escrever o teste que falha**

Em `tests/postgres/pcp-engineering.integration.ts`:

1. Logo depois da função `countingPool`, acrescente:

```ts
/** Família sintética de corte: OP-mãe em "A produzir" e partes em produção no Corte, com a OS "Cortar" em execução (chamado nº 9). */
async function corteFamily(parts: number) {
  const cortar = (await pool.query('select id, phase_id from brsteel_pcp.production_operations order by code limit 1')).rows[0];
  const worker = (await pool.query('select id from brsteel_pcp.workers order by name limit 1')).rows[0].id as string;
  const insert = async (status: string, phaseId: string | null, parentId: string | null) =>
    (await pool.query(`insert into brsteel_pcp.production_orders (kind, sku, quantity, status, phase_id, parent_order_id, created_by)
      values ('corte', 'SKU-CORTE-9', 1, $1, $2, $3, 'teste') returning id`, [status, phaseId, parentId])).rows[0].id as string;
  const motherId = await insert('a_produzir', null, null);
  await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position, status) values ($1, $2, 0, 'aberto')`, [motherId, cortar.id]);
  const children: { id: string; stepId: string }[] = [];
  for (let i = 0; i < parts; i++) {
    const id = await insert('produzindo', cortar.phase_id, motherId);
    const stepId = (await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position, status, worker_id, started_at)
      values ($1, $2, 0, 'em_execucao', $3, now()) returning id`, [id, cortar.id, worker])).rows[0].id as string;
    children.push({ id, stepId });
  }
  return { motherId, children };
}
```

2. No fim do arquivo, acrescente:

```ts
test('OP-mãe de corte conclui quando a última parte sai do quadro (chamado nº 9)', async () => {
  const { createPostgresKanbanRepository } = await import('@/server/persistence/postgres-pcp-kanban');
  const kanban = createPostgresKanbanRepository(writerPool);
  const asAdmin = { userId: 'admin', source: 'web' as const, clientId: null, idempotencyKey: null, isAdmin: true };
  const noLoss = { lossQuantity: 0, lossReasonId: null, notes: null };
  const status = async (id: string) => (await pool.query('select status from brsteel_pcp.production_orders where id = $1', [id])).rows[0].status as string;
  const { motherId, children: [first, second] } = await corteFamily(2);

  await kanban.finish(first.id, first.stepId, noLoss, asAdmin);
  assert.equal(await status(first.id), 'concluido');
  assert.equal(await status(motherId), 'a_produzir');
  const board = (await kanban.board(asAdmin)).data;
  const mother = board.cards.find(c => c.id === motherId)!;
  assert.deepEqual(mother.parts, { total: 2, open: 1, concluded: 1 });
  assert.equal(mother.allowed.moveTo, null);
  assert.equal(board.cards.find(c => c.id === first.id)!.parts, null);

  await kanban.finish(second.id, second.stepId, noLoss, asAdmin);
  assert.equal(await status(motherId), 'concluido');
  const moves = (await pool.query(`select from_column, to_column, user_id, payload from brsteel_pcp.production_order_events
    where order_id = $1 and kind = 'move'`, [motherId])).rows;
  assert.deepEqual(moves, [{ from_column: 'a_produzir', to_column: 'concluido', user_id: 'admin', payload: { automatic: true, reason: 'partes-concluidas' } }]);
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA no teste novo em `assert.deepEqual(mother.parts, …)`, porque `parts` vem `undefined`. Leia a
falha procurando "not ok" e a mensagem da asserção.

- [ ] **Passo 3: contrato do card**

Em `src/server/persistence/pcp-kanban-contract.ts`, no tipo `BoardCard`, logo depois da linha `parentNumber: number | null;`,
acrescente:

```ts
  /** Partes para o corte desta OP (chamado nº 9); null quando ela não tem partes. */
  parts: { total: number; open: number; concluded: number } | null;
```

- [ ] **Passo 4: repositório**

Em `src/server/persistence/postgres-pcp-kanban.ts`:

1. No import de `@/lib/pcp/kanban-rules`, acrescente `corteMotherCompletes`, `isCorteMother` e `type PartsCount`.

2. Logo antes da função `loadOrder`, acrescente:

```ts
/** Contagem das partes da OP `o` (abertas: em "A produzir", em produção ou suspensas), como JSON (chamado nº 9). */
const PARTS_SQL = `(select json_build_object('total', count(*), 'open', count(*) filter (where c.status in ('a_produzir', 'produzindo', 'suspenso')),
    'concluded', count(*) filter (where c.status = 'concluido')) from brsteel_pcp.production_orders c where c.parent_order_id = o.id) parts`;
```

3. Em `loadOrder`:
   - troque a assinatura por
     `async function loadOrder(db: Queryable, orderId: string, lock: boolean): Promise<KanbanOrder & { id: string; parentId: string | null }> {`;
   - na consulta, troque `select o.status, o.phase_id, o.quantity,` por
     `select o.status, o.phase_id, o.quantity, o.kind, o.parent_order_id, ${PARTS_SQL},`;
   - no objeto devolvido, troque `id: orderId, status: order.status as KanbanOrder['status'], phaseId: (order.phase_id as string) ?? null,` por:

```ts
    id: orderId, status: order.status as KanbanOrder['status'], phaseId: (order.phase_id as string) ?? null,
    kind: order.kind as KanbanOrder['kind'], parts: order.parts as PartsCount, parentId: (order.parent_order_id as string) ?? null,
```

4. Logo depois da função `lastMoverOf`, acrescente:

```ts
/**
 * Depois que uma parte sai do quadro, a OP-mãe de corte conclui se não sobrou parte aberta e ao menos uma foi
 * concluída (chamado nº 9). Roda na mesma transação de quem tirou a parte do quadro.
 */
async function concludeCorteMother(client: PoolClient, parentId: string | null, actor: BoardActor, workerId: string | null) {
  if (!parentId) return;
  const mother = await loadOrder(client, parentId, true);
  if (mother.status !== 'a_produzir' && mother.status !== 'produzindo') return;
  if (!isCorteMother(mother) || !corteMotherCompletes(mother.parts!)) return;
  await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [parentId]);
  await event(client, { orderId: parentId, kind: 'move', from: columnOf(mother), to: DONE, workerId, userId: actor.userId,
    payload: { automatic: true, reason: 'partes-concluidas' } });
  await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: parentId } });
}
```

   `event` e `recordWriteAudit` são declarados mais abaixo no arquivo. Isso não tem problema: eles só são chamados
   em tempo de execução. Se o TypeScript reclamar do uso antes da declaração, mova o helper para logo depois da
   função `event`.

5. Em `finish`, dentro do bloco `if (finishCompletesOrder(order, stepId)) { … }`, logo depois da linha
   `await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });`
   desse bloco, acrescente:

```ts
          await concludeCorteMother(client, order.parentId, actor, workerId);
```

6. Em `move`, procure o par de linhas:

```ts
        await event(client, { orderId, kind: 'move', from, to: target, workerId: people.kanbanActor.workerId, userId: actor.userId });
        await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });
```

   e acrescente logo depois:

```ts
        if (target === DONE) await concludeCorteMother(client, order.parentId, actor, people.kanbanActor.workerId);
```

7. No `board`:
   - na consulta das OPs, nos dois `select` da união, troque
     `(select coalesce(sum(quantity), 0) from brsteel_pcp.production_order_losses l where l.order_id = o.id) loss_total`
     por
     `(select coalesce(sum(quantity), 0) from brsteel_pcp.production_order_losses l where l.order_id = o.id) loss_total, ${PARTS_SQL}`;
   - no objeto `state`, logo depois de
     `status: o.status as KanbanOrder['status'], phaseId: (o.phase_id as string) ?? null, quantity: Number(o.quantity), lossTotal: Number(o.loss_total),`,
     acrescente a linha `kind: o.kind as KanbanOrder['kind'], parts: o.parts as PartsCount,`;
   - no card, logo depois da linha que começa com `parentNumber: o.parent_number == null ? null : Number(o.parent_number),`,
     acrescente a linha `parts: (o.parts as PartsCount).total > 0 ? (o.parts as PartsCount) : null,`.

- [ ] **Passo 5: rodar e ver passar**

Rodar: `npm run test:postgres`
Esperado: PASSA, com o teste novo incluído. Os testes de contagem de consultas do chamado nº 6 continuam passando,
porque as partes vêm nas mesmas consultas.

- [ ] **Passo 6: lint, tipos e commit**

Rodar: `npx eslint src/server/persistence/postgres-pcp-kanban.ts src/server/persistence/pcp-kanban-contract.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: sem erro novo.

```bash
git add src/server/persistence/postgres-pcp-kanban.ts src/server/persistence/pcp-kanban-contract.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): OP-mãe de corte conclui quando a última parte sai do quadro" -m "Chamado nº 9. Na mesma transação da saída da parte, a mãe de corte sem parte aberta e com parte concluída vai para Concluído; o quadro mostra as partes e não deixa mover a mãe." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 3: encerrar OP com motivo, e as partes abertas saem junto

**Arquivos:**
- Modificar: `src/server/persistence/pcp-kanban-contract.ts` (assinatura de `close`).
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts` (método `close` inteiro).
- Modificar: `src/server/operations/production-kanban.ts` (operação `close`).
- Modificar: `src/services/production-kanban-service.ts` (`closeOrder`).
- Teste: `tests/operations/production-kanban-operations.test.ts`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`. Muda o cenário de encerrar que já existe e entra um teste
  novo no fim.

**Interfaces:**
- Consome: `closeError` (Tarefa 1); `concludeCorteMother`, `loadOrder(...).parentId` e `corteFamily` (Tarefa 2).
- Produz: `KanbanRepository.close(orderId: string, actor: BoardActor, reason: string)`.
- Produz: a operação `close`, com a entrada `{ orderId: uuid, reason: string }`. O motivo passa por `trim` e tem de 3
  a 300 caracteres.
- Produz: `closeOrder(orderId: string, reason: string)`.

- [ ] **Passo 1: escrever os testes que falham**

1. Em `tests/operations/production-kanban-operations.test.ts`:
   - Na tabela do `it.each`, troque `['close', { orderId: ORDER }],` por `['close', { orderId: ORDER, reason: 'OP duplicada' }],`.
   - No teste `'sem permissão de leitura, não grava nem lê'`, troque `{ orderId: ORDER }` por
     `{ orderId: ORDER, reason: 'OP duplicada' }`.
   - Acrescente, dentro do mesmo `describe`:

```ts
  it('encerrar exige motivo de pelo menos 3 caracteres', async () => {
    const { repository, calls } = fakeRepository();
    const ops = createKanbanOperations(repository);
    await expect(ops.close(ctx, { orderId: ORDER })).rejects.toThrow();
    await expect(ops.close(ctx, { orderId: ORDER, reason: '  a ' })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
```

2. Em `tests/postgres/pcp-engineering.integration.ts`, no cenário de encerrar que já existe no teste do Kanban:
   - Troque as três chamadas a `kanban.close`:
     - `kanban.close(extraId, asLider)` passa a ser `kanban.close(extraId, asLider, 'OP duplicada')`;
     - `kanban.close(orderId, asAdmin)` passa a ser `kanban.close(orderId, asAdmin, 'OP duplicada')`;
     - `kanban.close(extraId, asAdmin)` passa a ser `kanban.close(extraId, asAdmin, 'OP duplicada')`.
   - Troque a linha
     `assert.deepEqual((await pool.query('select kind from brsteel_pcp.production_order_events where order_id = $1', [extraId])).rows.map(r => r.kind), ['close']);`
     por:

```ts
  assert.deepEqual((await pool.query('select kind, payload from brsteel_pcp.production_order_events where order_id = $1', [extraId])).rows,
    [{ kind: 'close', payload: { reason: 'OP duplicada' } }]);
```

3. No fim do mesmo arquivo, acrescente:

```ts
test('encerrar OP com motivo, em qualquer coluna; partes abertas saem junto (chamado nº 9)', async () => {
  const { createPostgresKanbanRepository } = await import('@/server/persistence/postgres-pcp-kanban');
  const kanban = createPostgresKanbanRepository(writerPool);
  const asAdmin = { userId: 'admin', source: 'web' as const, clientId: null, idempotencyKey: null, isAdmin: true };
  const noLoss = { lossQuantity: 0, lossReasonId: null, notes: null };
  const status = async (id: string) => (await pool.query('select status from brsteel_pcp.production_orders where id = $1', [id])).rows[0].status as string;

  // Mãe com uma parte concluída e uma aberta: encerrar a mãe leva a parte aberta junto e não mexe na concluída.
  const a = await corteFamily(2);
  await kanban.finish(a.children[0].id, a.children[0].stepId, noLoss, asAdmin);
  await kanban.close(a.motherId, asAdmin, 'Pulmão cancelado');
  assert.deepEqual([await status(a.motherId), await status(a.children[0].id), await status(a.children[1].id)], ['encerrado', 'concluido', 'encerrado']);
  const closes = (await pool.query(`select order_id, payload from brsteel_pcp.production_order_events
    where kind = 'close' and order_id = any($1)`, [[a.motherId, a.children[0].id, a.children[1].id]])).rows;
  assert.deepEqual(new Map(closes.map(r => [r.order_id, r.payload])), new Map([
    [a.motherId, { reason: 'Pulmão cancelado' }],
    [a.children[1].id, { reason: 'Pulmão cancelado', parentOrderId: a.motherId }],
  ]));

  // Encerrar a última parte aberta, com outra já concluída, conclui a mãe. A OS em execução da parte encerrada fica como está.
  const b = await corteFamily(2);
  await kanban.finish(b.children[0].id, b.children[0].stepId, noLoss, asAdmin);
  await kanban.close(b.children[1].id, asAdmin, 'Peça com defeito na chapa');
  assert.equal(await status(b.children[1].id), 'encerrado');
  assert.equal(await status(b.motherId), 'concluido');
  assert.equal((await pool.query('select status from brsteel_pcp.production_order_steps where id = $1', [b.children[1].stepId])).rows[0].status, 'em_execucao');
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/production-kanban-operations.test.ts && npm run test:postgres`
Esperado: FALHA. No Vitest, o caso sem motivo resolve em vez de rejeitar. No PostgreSQL, o `payload` do evento de
`close` vem `{}`, e a parte aberta da mãe encerrada continua `produzindo` ou causa uma recusa.

- [ ] **Passo 3: contrato**

Em `src/server/persistence/pcp-kanban-contract.ts`, troque a linha da interface
`close(orderId: string, actor: BoardActor): Promise<OperationResult<null>>;`, com o comentário acima dela, por:

```ts
  /** Encerra a OP em qualquer coluna do quadro, com motivo; as partes ainda abertas saem junto (chamado nº 9). */
  close(orderId: string, actor: BoardActor, reason: string): Promise<OperationResult<null>>;
```

- [ ] **Passo 4: repositório**

Em `src/server/persistence/postgres-pcp-kanban.ts`, troque o método `close` inteiro por:

```ts
    async close(orderId: string, actor: BoardActor, reason: string) {
      return withOperationalWrite(pool, async client => {
        const order = await loadOrder(client, orderId, true);
        const people = await loadPeople(client, actor);
        refuse(closeError(order, people.kanbanActor));
        // As partes ainda abertas saem junto; as concluídas ou já encerradas ficam como estão (chamado nº 9).
        const openParts = (await client.query(`select id, coalesce(phase_id::text, 'a_produzir') as column_key from brsteel_pcp.production_orders
          where parent_order_id = $1 and status in ('a_produzir', 'produzindo', 'suspenso') order by number for update`, [orderId])).rows as Row[];
        const targets = [{ id: orderId, from: columnOf(order), payload: { reason } as object },
          ...openParts.map(p => ({ id: String(p.id), from: String(p.column_key), payload: { reason, parentOrderId: orderId } as object }))];
        for (const target of targets) {
          await client.query(`update brsteel_pcp.production_orders set status = 'encerrado', updated_at = now() where id = $1`, [target.id]);
          await event(client, { orderId: target.id, kind: 'close', from: target.from, workerId: people.kanbanActor.workerId, userId: actor.userId,
            payload: target.payload });
          await recordWriteAudit(client, { operation: 'pcp.closeOrder', actor, target: { collection: 'pcp.orders', id: target.id } });
        }
        // Encerrar a última parte aberta pode concluir a OP-mãe de corte.
        await concludeCorteMother(client, order.parentId, actor, people.kanbanActor.workerId);
        return result(null, 'postgres');
      });
    },
```

- [ ] **Passo 5: operação e serviço**

1. Em `src/server/operations/production-kanban.ts`, na operação `close`:
   - troque `const data = z.object({ orderId: uuid }).strict().parse(input);` por
     `const data = z.object({ orderId: uuid, reason: z.string().trim().min(3).max(300) }).strict().parse(input);`;
   - troque `() => repository.close(data.orderId, boardActor(ctx))` por
     `() => repository.close(data.orderId, boardActor(ctx), data.reason)`.
2. Em `src/services/production-kanban-service.ts`, troque
   `export const closeOrder = (orderId: string) => post('close', { orderId });` por
   `export const closeOrder = (orderId: string, reason: string) => post('close', { orderId, reason });`.

   A tela que chama `closeOrder` muda na Tarefa 4. Até lá, `npm run typecheck:ci` acusa a chamada antiga em
   `BoardClient.tsx`. Para não deixar o commit quebrado, faça já nesta tarefa a troca mínima em
   `src/app/producao/quadro/BoardClient.tsx`: `svc.closeOrder(card.id)` passa a ser
   `svc.closeOrder(card.id, closeReason.trim())`. Acrescente também, logo depois da linha
   `const [closing, setClosing] = React.useState<BoardCard | null>(null);`, a linha
   `const [closeReason, setCloseReason] = React.useState('');`. A Tarefa 4 completa a tela.

- [ ] **Passo 6: rodar e ver passar**

Rodar: `npx vitest run tests/operations/production-kanban-operations.test.ts && npm run test:postgres`
Esperado: PASSA nas duas suítes.

- [ ] **Passo 7: lint, tipos e commit**

Rodar: `npx eslint src/server src/services/production-kanban-service.ts src/app/producao/quadro tests/operations/production-kanban-operations.test.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: sem erro novo. Se o lint acusar `setCloseReason` sem uso, ignore: ele passa a ser usado na Tarefa 4. Se o
aviso bloquear o commit, use-o já em `openClose`, como mostra a Tarefa 4, Passo 1, item 1.

```bash
git add src/server/persistence/pcp-kanban-contract.ts src/server/persistence/postgres-pcp-kanban.ts src/server/operations/production-kanban.ts src/services/production-kanban-service.ts src/app/producao/quadro/BoardClient.tsx tests/operations/production-kanban-operations.test.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): encerrar OP com motivo, em qualquer coluna do quadro" -m "Chamado nº 9. Só o administrador encerra; as partes ainda abertas saem junto com o mesmo motivo, as concluídas ficam; encerrar a última parte aberta pode concluir a mãe de corte." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 4: tela — "Encerrar OP" com motivo e andamento das partes

**Arquivos:**
- Modificar: `src/app/producao/quadro/BoardClient.tsx`.

**Interfaces:**
- Consome: `BoardCard.parts` (Tarefa 2) e `closeOrder(orderId, reason)` (Tarefa 3).
- Consome: o estado `closeReason` e `setCloseReason`, criado na Tarefa 3.

Esta tarefa não tem teste automático de tela: o projeto não tem infraestrutura para isso. A conferência é feita por
typecheck e lint. A validação do motivo também acontece no servidor, testada na Tarefa 3.

- [ ] **Passo 1: aplicar as mudanças**

Em `src/app/producao/quadro/BoardClient.tsx`:

1. Logo depois de `const openMove = (card: BoardCard) => { setBadge(''); setMoving(card); };`, acrescente:

```tsx
  const openClose = (card: BoardCard) => { setCloseReason(''); setClosing(card); };
```

   Em seguida, na lista de cards, troque `openClose={setClosing}` por `openClose={openClose}`.

2. Troque `confirmClose` inteira por:

```tsx
  const confirmClose = () => {
    if (!closing || closeReason.trim().length < 3) return;
    const card = closing, reason = closeReason.trim();
    act(`close-${card.id}`, async () => { const next = await svc.closeOrder(card.id, reason); setClosing(null); return next; }, 'OP encerrada.');
  };
```

3. No `CardView`, troque `<Trash2 className="mr-1 h-3 w-3" />Excluir OP` por `<Trash2 className="mr-1 h-3 w-3" />Encerrar OP`.

4. No `CardView`, logo depois do bloco que mostra `Pedido …` e `parte da OP …`, que termina em `)}`, acrescente:

```tsx
      {card.parts && <div className="text-xs text-muted-foreground">Partes: {card.parts.concluded} de {card.parts.total} concluídas</div>}
```

5. Na janela de encerrar, troque o título e o parágrafo, de `<DialogHeader><DialogTitle>Excluir a OP` até o
   `</p>` seguinte, por:

```tsx
          <DialogHeader><DialogTitle>Encerrar a OP {closing ? opLabel(closing) : ''}?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {closing?.description ?? closing?.sku} · {closing ? fmt(closing.quantity) : ''} un. A OP sai do quadro e não conta mais em nenhum relatório
            nem no &quot;Em OP&quot; do gerador. As partes ainda abertas saem junto; as já concluídas ficam como estão. Fica registrada como encerrada, com o motivo.
          </p>
          <div className="space-y-1"><Label htmlFor="close-reason">Motivo (obrigatório)</Label>
            <Textarea id="close-reason" rows={2} value={closeReason} onChange={e => setCloseReason(e.target.value)} /></div>
```

6. No botão de confirmar da mesma janela, troque `disabled={busy !== null}>` e o texto final `Excluir OP` por
   `disabled={busy !== null || closeReason.trim().length < 3}>` e `Encerrar OP`. O resto do botão fica igual.

- [ ] **Passo 2: lint, tipos e commit**

Rodar: `npx eslint src/app/producao/quadro && npm run typecheck:ci`
Esperado: sem erro novo.

```bash
git add src/app/producao/quadro/BoardClient.tsx
git commit -m "feat(pcp): tela pede o motivo ao encerrar OP e mostra as partes da mãe" -m "Chamado nº 9." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 5: correção das OPs-mãe de corte paradas

**Arquivos:**
- Modificar: `scripts/pcp-concluir-ops-finalizadas.ts` (arquivo inteiro).
- Modificar: `scripts/README.md`, na linha de `pcp-concluir-ops-finalizadas.ts`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`. O teste do chamado nº 8 ganha um ajuste, e um teste novo
  entra no fim.

**Interfaces:**
- Consome: `corteFamily` (Tarefa 2).
- Produz: `checkSql(): string`, com as colunas `motivo`, `kind`, `origin`, `coluna` e `ops`.
- Produz: `concludeSql(): string`.
- Produz: `REASON_FINISHED = 'correcao-chamado-8'` e `REASON_CORTE_MOTHER = 'correcao-chamado-9'`.

- [ ] **Passo 1: escrever o teste que falha**

Em `tests/postgres/pcp-engineering.integration.ts`:

1. No teste `'correção do chamado nº 8: …'`, troque a contagem da auditoria por uma restrita ao motivo do nº 8:

```ts
  const audits = async () => Number((await pool.query(`select count(*) from brsteel_write.audit where operation = 'pcp.concludeFinishedOrders' and target_id = 'correcao-chamado-8'`)).rows[0].count);
```

2. No fim do arquivo, acrescente:

```ts
test('correção do chamado nº 9: conclui a OP-mãe de corte sem parte aberta, uma vez', async () => {
  const { checkSql, concludeSql } = await import('../../scripts/pcp-concluir-ops-finalizadas');
  const pronta = await corteFamily(2);
  await pool.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null where id = any($1)`, [pronta.children.map(c => c.id)]);
  const aberta = await corteFamily(2);
  await pool.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null where id = $1`, [aberta.children[0].id]);
  const pending9 = async () => ((await pool.query(checkSql())).rows as { motivo: string; ops: number }[])
    .filter(r => r.motivo === 'correcao-chamado-9').reduce((n, r) => n + Number(r.ops), 0);
  const audits9 = async () => Number((await pool.query(`select count(*) from brsteel_write.audit where operation = 'pcp.concludeFinishedOrders' and target_id = 'correcao-chamado-9'`)).rows[0].count);
  const status = async (id: string) => (await pool.query('select status from brsteel_pcp.production_orders where id = $1', [id])).rows[0].status as string;

  assert.ok(await pending9() >= 1);
  const auditsBefore = await audits9();
  await pool.query(concludeSql());
  assert.equal(await status(pronta.motherId), 'concluido');
  assert.equal(await status(aberta.motherId), 'a_produzir');
  const moves = (await pool.query(`select from_column, user_id, payload from brsteel_pcp.production_order_events where order_id = $1 and kind = 'move'`, [pronta.motherId])).rows;
  assert.deepEqual(moves, [{ from_column: 'a_produzir', user_id: 'script', payload: { automatic: true, reason: 'correcao-chamado-9' } }]);
  assert.equal(await pending9(), 0);
  assert.equal(await audits9(), auditsBefore + 1);

  // Segunda execução: nada mais a concluir, nenhum evento e nenhuma auditoria nova.
  await pool.query(concludeSql());
  assert.equal(Number((await pool.query(`select count(*) from brsteel_pcp.production_order_events where order_id = $1 and kind = 'move'`, [pronta.motherId])).rows[0].count), 1);
  assert.equal(await audits9(), auditsBefore + 1);
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA no teste novo. `pending9()` dá 0, porque a coluna `motivo` não existe, e
`assert.ok(await pending9() >= 1)` falha.

- [ ] **Passo 3: script com os dois critérios**

Substitua `scripts/pcp-concluir-ops-finalizadas.ts` inteiro:

```ts
/**
 * Correções dos chamados nº 8 e nº 9: conclui as OPs que ficaram no quadro sem nada a fazer.
 * - Chamado nº 8: OP com todas as OS executadas. Até ele, finalizar a última OS não concluía a OP.
 * - Chamado nº 9: OP-mãe de corte sem parte aberta e com ao menos uma parte concluída. Até ele, a mãe ficava em
 *   "A produzir" para sempre e contava no "Em OP" do gerador.
 *
 * O script só gera SQL, para aplicar com o Supabase CLI vinculado. Ele não lê nem grava banco:
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --check-sql
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --emit-sql /privado/concluir-ops.sql
 * Os dois critérios leem o estado de antes da execução: se o do nº 8 concluir a última parte de uma mãe, a mãe entra
 * na execução seguinte. Rodar o SQL de novo não conclui nada além do que já foi corrigido.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const s = 'brsteel_pcp';
export const REASON_FINISHED = 'correcao-chamado-8';
export const REASON_CORTE_MOTHER = 'correcao-chamado-9';

const onBoard = `o.status in ('a_produzir', 'produzindo')`;
/** Chamado nº 8: OP com pelo menos uma OS e todas as OS executadas. */
const finished = `exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id)
    and not exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id and t.status <> 'executada')`;
/** Chamado nº 9: OP-mãe de corte sem parte aberta e com ao menos uma parte concluída. */
const corteMotherDone = `o.kind = 'corte' and o.parent_order_id is null
    and exists (select 1 from ${s}.production_orders c where c.parent_order_id = o.id and c.status = 'concluido')
    and not exists (select 1 from ${s}.production_orders c where c.parent_order_id = o.id and c.status in ('a_produzir', 'produzindo', 'suspenso'))`;
/** Motivo de cada OP: o do primeiro critério que ela cumpre, ou null. */
const reason = `case when ${finished} then '${REASON_FINISHED}' when ${corteMotherDone} then '${REASON_CORTE_MOTHER}' end`;

/** Consulta só de leitura: quantas OPs a correção concluiria, por motivo, tipo, origem e coluna. */
export function checkSql(): string {
  return `select o.motivo, o.kind, o.origin, coalesce(p.name, 'A produzir') as coluna, count(*)::int as ops
from (select o.*, ${reason} as motivo from ${s}.production_orders o where ${onBoard}) o
left join ${s}.production_phases p on p.id = o.phase_id
where o.motivo is not null
group by 1, 2, 3, 4 order by 1, 2, 3, 4;
`;
}

/**
 * Transação da correção: conclui as OPs, grava um evento `move` por OP com o motivo dela e uma linha de auditoria por
 * motivo presente no lote, só quando alguma OP foi concluída por ele.
 */
export function concludeSql(): string {
  return `begin;
with alvo as (
  select o.id, coalesce(o.phase_id::text, 'a_produzir') as from_column, ${reason} as motivo
  from ${s}.production_orders o
  where ${onBoard} and ((${finished}) or (${corteMotherDone}))
  order by o.number
  for update of o
), concluidas as (
  update ${s}.production_orders o set status = 'concluido', phase_id = null, updated_at = now()
  from alvo where o.id = alvo.id
  returning o.id, alvo.from_column, alvo.motivo
), eventos as (
  insert into ${s}.production_order_events (order_id, kind, from_column, to_column, user_id, payload)
  select id, 'move', from_column, 'concluido', 'script', jsonb_build_object('automatic', true, 'reason', motivo) from concluidas
  returning payload->>'reason' as motivo
)
insert into brsteel_write.audit (id, operation, user_id, source, target_collection, target_id)
select gen_random_uuid()::text, 'pcp.concludeFinishedOrders', 'script', 'web', 'pcp.orders', motivo
from (select distinct motivo from eventos) m;
commit;
`;
}

function main() {
  const { values } = parseArgs({ options: { 'check-sql': { type: 'boolean' }, 'emit-sql': { type: 'string' } } });
  if (values['check-sql']) { process.stdout.write(checkSql()); return; }
  if (values['emit-sql']) {
    writeFileSync(values['emit-sql'], concludeSql(), { mode: 0o600, flag: 'wx' });
    console.log(`SQL gerado em ${values['emit-sql']}. Confira antes com --check-sql e aplique com o Supabase CLI vinculado.`);
    return;
  }
  console.error('Informe --check-sql ou --emit-sql <arquivo>.');
  process.exit(2);
}

if (process.argv[1]?.endsWith('pcp-concluir-ops-finalizadas.ts')) main();
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `npm run test:postgres`
Esperado: PASSA, com o teste do chamado nº 8 e o teste novo.

- [ ] **Passo 5: catálogo**

Em `scripts/README.md`, troque a descrição da linha de `pcp-concluir-ops-finalizadas.ts`, a segunda célula da
tabela, por:

```md
Correções dos chamados nº 8 e nº 9: conclui as OPs do Kanban que ficaram no quadro sem nada a fazer, seja com todas as OS executadas (`correcao-chamado-8`), seja OP-mãe de corte sem parte aberta e com parte concluída (`correcao-chamado-9`). Cada OP ganha um evento `move` com o motivo, e cada motivo presente no lote ganha uma linha de auditoria em nome de `script`. Não lê nem grava banco: `--check-sql` imprime a conferência só de leitura e `--emit-sql` grava a transação para aplicar pelo Supabase CLI vinculado. Repetível sem efeito novo. Em banco hospedado, exige escopo autorizado.
```

- [ ] **Passo 6: lint, tipos e commit**

Rodar: `npx eslint scripts/pcp-concluir-ops-finalizadas.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: sem erro novo.

```bash
git add scripts/pcp-concluir-ops-finalizadas.ts scripts/README.md tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): correção conclui as OPs-mãe de corte paradas" -m "Chamado nº 9. Segundo critério do script: mãe de corte sem parte aberta e com parte concluída, com motivo correcao-chamado-9 e auditoria por motivo." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 6: verificar e aplicar a correção (com autorização)

Esta tarefa fica com o controlador, não com um subagente.

- [ ] **Passo 1: suítes completas**

Rode, uma de cada vez:

- `npm run lint`
- `npm run typecheck:ci`
- `PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH" npm run test:vitest`
- `npm run test:postgres`

- [ ] **Passo 2: conferência só de leitura em produção**

```bash
D=$(mktemp -d)
node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --check-sql > "$D/check.sql"
supabase db query --linked --project-ref mmewkphsrnttkzvpyddv --workdir "$D" -f "$D/check.sql"
```

Esperado: 15 OPs `corte` em "A produzir", com o motivo `correcao-chamado-9`. Mostre a contagem ao usuário.

- [ ] **Passo 3: aplicar (só com a autorização explícita do usuário)**

```bash
node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --emit-sql "$D/concluir-ops.sql"
supabase db query --linked --project-ref mmewkphsrnttkzvpyddv --workdir "$D" -f "$D/concluir-ops.sql"
```

Depois, repita o Passo 2. Esperado: nenhuma linha.
