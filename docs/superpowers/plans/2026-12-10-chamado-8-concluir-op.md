# Chamado nº 8: a OP vai sozinha para Concluído — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou
> superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para
> acompanhamento.

**Objetivo:** quando a OS finalizada é a última do roteiro, a OP vai para Concluído na mesma gravação, e um script de
correção libera as OPs que já ficaram paradas assim.

**Arquitetura:** uma regra pura nova, `finishCompletesOrder`, entra em `src/lib/pcp/kanban-rules.ts`. O método
`finish` do repositório PostgreSQL usa a regra para concluir a OP na mesma transação. A conclusão grava o evento
`move` automático e a auditoria. A tela escolhe o aviso pelo quadro que a gravação devolve. O script
`scripts/pcp-concluir-ops-finalizadas.ts` gera o SQL da correção, que é aplicado uma vez pelo Supabase CLI.

**Stack:** Next.js 15.5 e React no cliente; `pg` 8.23.0 no PostgreSQL 17 (Supabase). Os testes usam Vitest 5 e
`node:test` com PostgreSQL descartável em Docker.

**Contexto:**
- [Desenho aprovado](../specs/2026-12-10-chamado-8-concluir-op-design.md).
- [Diagnóstico dos chamados](2026-12-10-chamados-kanban-diagnostico.md).
- A branch `claude/chamado-8-concluir-op` foi criada sobre `claude/chamado-6-latencia`. Já valem, portanto:
  - o mover repetido sem erro;
  - a gravação que devolve o quadro;
  - `BoardSnapshot` e `newerSnapshot`.

## Restrições globais

- Node.js 22.13 ou superior na linha 22. Para `npm run test:postgres`, Docker em execução e a porta 55436 livre. Para
  `npm run test:vitest`, Java 21 no PATH: `PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH"`.
- Nenhuma dependência nova.
- O repositório é público. Logs, testes e exemplos não levam nome, e-mail, crachá real nem id de usuário.
- Os textos para o usuário seguem em português do Brasil, no tom das mensagens do quadro.
- O SQL da correção só é aplicado em produção com autorização explícita do usuário. O script nunca lê nem grava banco.
- `npm run lint` e `npm run typecheck:ci` não podem aumentar as baselines.

## Arquivos

| Arquivo | Responsabilidade | Tarefa |
| --- | --- | --- |
| `src/lib/pcp/kanban-rules.ts` | Regra pura `finishCompletesOrder` | 1 |
| `src/server/persistence/postgres-pcp-kanban.ts` | `finish` conclui a OP quando a regra manda | 1 |
| `src/app/producao/quadro/board-snapshot.ts` | Aviso da finalização (`finishToast`) | 2 |
| `src/app/producao/quadro/BoardClient.tsx` | Usa o aviso conforme o quadro devolvido | 2 |
| `scripts/pcp-concluir-ops-finalizadas.ts` (novo) | Gera o SQL de conferência e o da correção | 3 |
| `scripts/README.md` | Catálogo de scripts | 3 |

Testes:
- `tests/operations/pcp-kanban-rules.test.ts`
- `tests/operations/board-snapshot.test.ts`
- `tests/postgres/pcp-engineering.integration.ts`

---

### Tarefa 1: finalizar a última OS conclui a OP

**Arquivos:**
- Modificar: `src/lib/pcp/kanban-rules.ts`, logo depois da função `finishError`.
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts`, no import de `@/lib/pcp/kanban-rules` e no método `finish`.
- Teste: `tests/operations/pcp-kanban-rules.test.ts`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`, no teste "Kanban de OPs: líder move, membro executa…".

**Interfaces:**
- Produz: `finishCompletesOrder(order: KanbanOrder, stepId: string): boolean`.
- Produz: `KanbanRepository.finish` conclui a OP quando a OS era a última. Nesse caso grava:
  - um evento `move` com `to_column = 'concluido'` e `payload = { automatic: true }`;
  - a auditoria `pcp.moveOrder`.

- [ ] **Passo 1: escrever o teste unitário que falha**

Em `tests/operations/pcp-kanban-rules.test.ts`, incluir `finishCompletesOrder` no import de `@/lib/pcp/kanban-rules`
e acrescentar no fim do arquivo:

```ts
describe('conclusão automática (chamado nº 8)', () => {
  it('a OP conclui quando a OS finalizada é a última que faltava no roteiro', () => {
    const naUltima = order({ status: 'produzindo', phaseId: 'F-check-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'executada', 'dobrador1'), step('s3', 'F-check-dobra', 2, 'em_execucao', 'lider')]);
    expect(finishCompletesOrder(naUltima, 's3')).toBe(true);
    // Parte de OP: uma OS só, no Corte.
    const parte = order({ status: 'produzindo', phaseId: 'F-corte' }, [step('c1', 'F-corte', 0, 'em_execucao', 'cortador')]);
    expect(finishCompletesOrder(parte, 'c1')).toBe(true);
  });

  it('não conclui enquanto resta OS aberta ou em execução, mesmo em outra fase', () => {
    const naDobra = order({ status: 'produzindo', phaseId: 'F-dobra' },
      [step('s1', 'F-check-corte', 0, 'executada', 'lider'), step('s2', 'F-dobra', 1, 'em_execucao', 'dobrador1'), step('s3', 'F-check-dobra', 2)]);
    expect(finishCompletesOrder(naDobra, 's2')).toBe(false);
    expect(finishCompletesOrder(naDobra, 'nao-existe')).toBe(false);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: FALHA com `finishCompletesOrder is not a function`.

- [ ] **Passo 3: implementar a regra**

Em `src/lib/pcp/kanban-rules.ts`, logo depois da função `finishError`:

```ts
/**
 * Finalizar `stepId` executa a última OS que faltava no roteiro: a OP vai para Concluído na mesma gravação, sem o
 * líder passar o card (chamado nº 8). Quem pode finalizar continua decidido por `finishError`.
 */
export function finishCompletesOrder(order: KanbanOrder, stepId: string): boolean {
  return order.steps.some(s => s.id === stepId) && order.steps.every(s => s.id === stepId || s.status === 'executada');
}
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`
Esperado: PASSA, todos os testes do arquivo.

- [ ] **Passo 5: escrever o teste de integração que falha**

Em `tests/postgres/pcp-engineering.integration.ts`, no teste do Kanban, faça duas trocas.

Primeira troca:

```ts
  await kanban.finish(orderId, checkStep, { lossQuantity: 1, lossReasonId: reason, notes: 'Uma peça veio amassada do corte' }, asLider);
  c = await card();
  assert.equal(c.currentQuantity, 9);
```

passa a ser:

```ts
  await kanban.finish(orderId, checkStep, { lossQuantity: 1, lossReasonId: reason, notes: 'Uma peça veio amassada do corte' }, asLider);
  c = await card();
  // Chamado nº 8: ainda há OS no roteiro, então a OP continua na fase.
  assert.equal(c.column, check.phaseId);
  assert.equal(c.currentQuantity, 9);
```

Segunda troca:

```ts
  c = await card();
  assert.equal(c.allowed.moveTo, 'concluido');
  // Chamado nº 6: dois cliques ao mesmo tempo. A segunda transação espera a trava da OP, repete e encontra o card já movido.
  await Promise.all([kanban.move(orderId, 'concluido', asLider), kanban.move(orderId, 'concluido', asLider)]);
  c = await card();
  assert.equal(c.column, 'concluido');
```

passa a ser:

```ts
  // Chamado nº 8: era a última OS do roteiro, então a OP já foi para Concluído, sem o líder passar o card.
  c = await card();
  assert.equal(c.column, 'concluido');
  assert.equal(c.allowed.moveTo, null);
  const autoMove = (await pool.query(`select payload from brsteel_pcp.production_order_events
    where order_id = $1 and kind = 'move' order by created_at desc limit 1`, [orderId])).rows[0];
  assert.deepEqual(autoMove.payload, { automatic: true });
  // Chamado nº 6: "Passar para Concluído" em dois cliques ao mesmo tempo, numa tela desatualizada, não dá erro nem grava nada.
  await Promise.all([kanban.move(orderId, 'concluido', asLider), kanban.move(orderId, 'concluido', asLider)]);
  c = await card();
  assert.equal(c.column, 'concluido');
```

A asserção `assert.deepEqual(kinds, ['move', 'start', 'finish', 'loss', 'move', 'start', 'pause', 'resume', 'pause', 'finish', 'move'])`
**não muda**. O último `move` passa a ser o automático e tem o mesmo `created_at` do `finish`. Com a ordenação por
`created_at, kind`, ele aparece depois do `finish`.

- [ ] **Passo 6: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA no teste do Kanban em `assert.equal(c.column, 'concluido')`, porque a OP ainda está na fase da
Dobra. Para achar a falha, procure "not ok" e a mensagem da asserção na saída.

Falhas instáveis conhecidas, sem relação com esta tarefa:
- timeout de conexão;
- "could not serialize access";
- `operational-write.integration.ts:545`;
- `operational.integration.ts:170`.

- [ ] **Passo 7: concluir a OP no `finish`**

Em `src/server/persistence/postgres-pcp-kanban.ts`:

1. Acrescente `finishCompletesOrder` ao import de `@/lib/pcp/kanban-rules`. `DONE` e `columnOf` já estão nele.
2. No método `finish`, procure a linha:

```ts
        await client.query('update brsteel_pcp.production_orders set updated_at = now() where id = $1', [orderId]);
```

e troque por:

```ts
        // Chamado nº 8: a OS finalizada era a última do roteiro, então a OP vai para Concluído na mesma transação.
        if (finishCompletesOrder(order, stepId)) {
          await client.query(`update brsteel_pcp.production_orders set status = 'concluido', phase_id = null, updated_at = now() where id = $1`, [orderId]);
          await event(client, { orderId, kind: 'move', from: columnOf(order), to: DONE, workerId, userId: actor.userId, payload: { automatic: true } });
          await recordWriteAudit(client, { operation: 'pcp.moveOrder', actor, target: { collection: 'pcp.orders', id: orderId } });
        } else {
          await client.query('update brsteel_pcp.production_orders set updated_at = now() where id = $1', [orderId]);
        }
```

A gravação da auditoria `pcp.finishStep` e o `return` que vêm depois ficam como estão.

- [ ] **Passo 8: rodar e ver passar**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts && npm run test:postgres`
Esperado: PASSA nas duas suítes.

- [ ] **Passo 9: lint, tipos e commit**

Rodar: `npx eslint src/lib/pcp/kanban-rules.ts src/server/persistence/postgres-pcp-kanban.ts tests/operations/pcp-kanban-rules.test.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: lint sem erro e typecheck dentro da baseline (25 de 25).

```bash
git add src/lib/pcp/kanban-rules.ts src/server/persistence/postgres-pcp-kanban.ts tests/operations/pcp-kanban-rules.test.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): OP vai sozinha para Concluído ao finalizar a última OS" -m "Chamados nº 8 e nº 5. Quem finaliza a última OS do roteiro conclui a OP na mesma transação, com evento move automático e auditoria; não depende mais do líder da fase." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 2: o aviso diz quando a OP foi para Concluído

**Arquivos:**
- Modificar: `src/app/producao/quadro/board-snapshot.ts`
- Modificar: `src/app/producao/quadro/BoardClient.tsx` (`act`, `confirmFinish` e o import de `./board-snapshot`)
- Teste: `tests/operations/board-snapshot.test.ts`

**Interfaces:**
- Consome: `BoardSnapshot = { board: Board; asOf: string }` (de `@/server/persistence/pcp-kanban-contract`). A coluna
  de uma OP concluída é `'concluido'`.
- Produz: `finishToast(snapshot: BoardSnapshot, cardId: string): string`.

- [ ] **Passo 1: escrever o teste que falha**

Em `tests/operations/board-snapshot.test.ts`, trocar o import `import { newerSnapshot } from '@/app/producao/quadro/board-snapshot';`
por `import { finishToast, newerSnapshot } from '@/app/producao/quadro/board-snapshot';` e acrescentar no fim:

```ts
describe('aviso da finalização (chamado nº 8)', () => {
  const snapWith = (cards: { id: string; column: string }[]): BoardSnapshot =>
    ({ board: { columns: [], cards: cards as BoardSnapshot['board']['cards'], lossReasons: [], actorWorker: null }, asOf: '2026-12-10T12:00:00.000Z' });

  it('avisa quando a OP foi junto para Concluído', () => {
    expect(finishToast(snapWith([{ id: 'op-1', column: 'concluido' }]), 'op-1')).toBe('OS finalizada e OP concluída.');
  });

  it('mantém o aviso de hoje quando a OP continua no quadro ou não veio no quadro', () => {
    expect(finishToast(snapWith([{ id: 'op-1', column: 'fase-dobra' }]), 'op-1')).toBe('OS finalizada.');
    expect(finishToast(snapWith([]), 'op-1')).toBe('OS finalizada.');
  });
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npx vitest run tests/operations/board-snapshot.test.ts`
Esperado: FALHA com `finishToast is not a function`.

- [ ] **Passo 3: implementar o aviso**

Em `src/app/producao/quadro/board-snapshot.ts`, acrescentar no fim:

```ts
/** Aviso da finalização: diz quando a OP foi junto para Concluído (chamado nº 8). */
export function finishToast(snapshot: BoardSnapshot, cardId: string): string {
  return snapshot.board.cards.find(c => c.id === cardId)?.column === 'concluido' ? 'OS finalizada e OP concluída.' : 'OS finalizada.';
}
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `npx vitest run tests/operations/board-snapshot.test.ts`
Esperado: PASSA, 4 testes.

- [ ] **Passo 5: a tela usa o aviso**

Em `src/app/producao/quadro/BoardClient.tsx`:

1. Troque `import { newerSnapshot } from './board-snapshot';` por `import { finishToast, newerSnapshot } from './board-snapshot';`.
2. Troque o começo de `act`:

```ts
  const act = (key: string, run: () => Promise<BoardSnapshot>, done: string) => {
    setBusy(key);
    run().then(next => { apply(next); toast({ title: done }); })
```

por:

```ts
  const act = (key: string, run: () => Promise<BoardSnapshot>, done: string | ((next: BoardSnapshot) => string)) => {
    setBusy(key);
    run().then(next => { apply(next); toast({ title: typeof done === 'string' ? done : done(next) }); })
```

3. Em `confirmFinish`, troque o último argumento `}, 'OS finalizada.');` por `}, next => finishToast(next, card.id));`.

A assinatura `act` que `CardView` recebe (`done: string`) não muda: uma função que aceita `string | (…)` serve onde
se espera `string`.

- [ ] **Passo 6: lint, tipos e commit**

Rodar: `npx eslint src/app/producao/quadro tests/operations/board-snapshot.test.ts && npm run typecheck:ci`
Esperado: sem erro novo.

```bash
git add src/app/producao/quadro/board-snapshot.ts src/app/producao/quadro/BoardClient.tsx tests/operations/board-snapshot.test.ts
git commit -m "feat(pcp): aviso diz quando a OP foi para Concluído ao finalizar" -m "Chamado nº 8." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 3: script de correção das OPs já finalizadas

**Arquivos:**
- Criar: `scripts/pcp-concluir-ops-finalizadas.ts`
- Modificar: `scripts/README.md`, na tabela "Operação do banco e rotinas de integração", logo depois da linha de
  `pcp-import-iapp-orders.ts`.
- Teste: `tests/postgres/pcp-engineering.integration.ts`, com um teste novo no fim do arquivo.

**Interfaces:**
- Produz: `checkSql(): string`, uma consulta só de leitura com as colunas `kind`, `coluna` e `ops`.
- Produz: `concludeSql(): string`, a transação da correção.
- Produz: `CORRECTION_REASON = 'correcao-chamado-8'`.

- [ ] **Passo 1: escrever o teste que falha**

No fim de `tests/postgres/pcp-engineering.integration.ts`, acrescentar:

```ts
test('correção do chamado nº 8: conclui só as OPs com todas as OS executadas, uma vez', async () => {
  const { checkSql, concludeSql } = await import('../../scripts/pcp-concluir-ops-finalizadas');
  const operation = (await pool.query('select id, phase_id from brsteel_pcp.production_operations order by code limit 1')).rows[0];
  const order = async (sku: string, status: string, stepStatus: string) => {
    const id = (await pool.query(`insert into brsteel_pcp.production_orders (kind, sku, quantity, status, phase_id, created_by)
      values ('corte', $1, 1, $2, $3, 'teste') returning id`, [sku, status, status === 'produzindo' ? operation.phase_id : null])).rows[0].id as string;
    await pool.query(`insert into brsteel_pcp.production_order_steps (order_id, operation_id, position, status) values ($1, $2, 0, $3)`,
      [id, operation.id, stepStatus]);
    return id;
  };
  const parada = await order('SKU-FIX-1', 'produzindo', 'executada');
  const aberta = await order('SKU-FIX-2', 'produzindo', 'em_execucao');
  const concluida = await order('SKU-FIX-3', 'concluido', 'executada');
  const pending = async () => ((await pool.query(checkSql())).rows as { ops: number }[]).reduce((n, r) => n + Number(r.ops), 0);
  const audits = async () => Number((await pool.query(`select count(*) from brsteel_write.audit where operation = 'pcp.concludeFinishedOrders'`)).rows[0].count);
  const status = async (id: string) => (await pool.query('select status, phase_id from brsteel_pcp.production_orders where id = $1', [id])).rows[0];

  assert.ok(await pending() >= 1);
  const auditsBefore = await audits();
  await pool.query(concludeSql());
  assert.deepEqual(await status(parada), { status: 'concluido', phase_id: null });
  assert.equal((await status(aberta)).status, 'produzindo');
  assert.equal((await status(concluida)).status, 'concluido');
  const moves = (await pool.query(`select order_id, from_column, to_column, user_id, payload from brsteel_pcp.production_order_events
    where order_id = any($1) and kind = 'move'`, [[parada, aberta, concluida]])).rows;
  assert.deepEqual(moves, [{ order_id: parada, from_column: operation.phase_id, to_column: 'concluido', user_id: 'script',
    payload: { automatic: true, reason: 'correcao-chamado-8' } }]);
  assert.equal(await pending(), 0);
  assert.equal(await audits(), auditsBefore + 1);

  // Segunda execução: nada mais a concluir, nenhum evento novo.
  await pool.query(concludeSql());
  assert.equal(Number((await pool.query('select count(*) from brsteel_pcp.production_order_events where order_id = $1', [parada])).rows[0].count), 1);
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run test:postgres`
Esperado: FALHA no teste novo, porque o import de `../../scripts/pcp-concluir-ops-finalizadas` não acha o módulo.

- [ ] **Passo 3: criar o script**

Criar `scripts/pcp-concluir-ops-finalizadas.ts`:

```ts
/**
 * Correção do chamado nº 8: conclui as OPs que ainda estão no quadro com todas as OS executadas.
 * Até o chamado nº 8, finalizar a última OS não concluía a OP. As que ficaram paradas assim saem por aqui, uma vez.
 *
 * O script só gera SQL, para aplicar com o Supabase CLI vinculado. Ele não lê nem grava banco:
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --check-sql
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --emit-sql /privado/concluir-ops.sql
 * Rodar o SQL de novo não conclui nada além do que já foi corrigido: as OPs concluídas deixam de ser elegíveis.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const s = 'brsteel_pcp';
export const CORRECTION_REASON = 'correcao-chamado-8';

/** OP ainda no quadro, com pelo menos uma OS e todas as OS executadas. */
const finished = `o.status in ('a_produzir', 'produzindo')
    and exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id)
    and not exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id and t.status <> 'executada')`;

/** Consulta só de leitura: quantas OPs a correção concluiria, por tipo e coluna. */
export function checkSql(): string {
  return `select o.kind, coalesce(p.name, 'A produzir') as coluna, count(*)::int as ops
from ${s}.production_orders o left join ${s}.production_phases p on p.id = o.phase_id
where ${finished}
group by 1, 2 order by 1, 2;
`;
}

/** Transação da correção: conclui as OPs, grava um evento `move` por OP e uma linha de auditoria para o lote. */
export function concludeSql(): string {
  return `begin;
with alvo as (
  select o.id, coalesce(o.phase_id::text, 'a_produzir') as from_column
  from ${s}.production_orders o
  where ${finished}
  for update of o
), concluidas as (
  update ${s}.production_orders o set status = 'concluido', phase_id = null, updated_at = now()
  from alvo where o.id = alvo.id
  returning o.id, alvo.from_column
)
insert into ${s}.production_order_events (order_id, kind, from_column, to_column, user_id, payload)
select id, 'move', from_column, 'concluido', 'script', '{"automatic": true, "reason": "${CORRECTION_REASON}"}'::jsonb from concluidas;
insert into brsteel_write.audit (id, operation, user_id, source, target_collection, target_id)
  values (gen_random_uuid()::text, 'pcp.concludeFinishedOrders', 'script', 'web', 'pcp.orders', '${CORRECTION_REASON}');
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
Esperado: PASSA, com o teste novo incluído.

- [ ] **Passo 5: catálogo de scripts**

Em `scripts/README.md`, na tabela "Operação do banco e rotinas de integração", logo depois da linha de
`pcp-import-iapp-orders.ts`, acrescentar:

```md
| [`pcp-concluir-ops-finalizadas.ts`](pcp-concluir-ops-finalizadas.ts) | Correção do chamado nº 8: conclui as OPs do Kanban que ainda estão no quadro com todas as OS executadas. Cada OP ganha um evento `move` com `reason` `correcao-chamado-8`, e o lote ganha uma linha de auditoria em nome de `script`. Não lê nem grava banco: `--check-sql` imprime a conferência só de leitura e `--emit-sql` grava a transação para aplicar pelo Supabase CLI vinculado. Repetível sem efeito novo. Em banco hospedado, exige escopo autorizado. |
```

- [ ] **Passo 6: lint, tipos e commit**

Rodar: `npx eslint scripts/pcp-concluir-ops-finalizadas.ts tests/postgres/pcp-engineering.integration.ts && npm run typecheck:ci`
Esperado: sem erro novo.

```bash
git add scripts/pcp-concluir-ops-finalizadas.ts scripts/README.md tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): script de correção das OPs já finalizadas" -m "Chamado nº 8. Gera o SQL que conclui as OPs paradas no quadro com todas as OS executadas, com evento de correção e auditoria. Repetível sem efeito novo." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarefa 4: verificar e aplicar a correção (com autorização)

Esta tarefa fica com o controlador, não com um subagente.

- [ ] **Passo 1: suítes completas**

Rodar, uma de cada vez:
- `npm run lint`
- `npm run typecheck:ci`
- `PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH" npm run test:vitest`
- `npm run test:postgres`

Esperado: tudo passa, sem aumento de baseline. Se falhar um dos testes instáveis conhecidos, rode de novo uma vez e
registre.

- [ ] **Passo 2: conferência só de leitura em produção**

Da raiz do repositório, com um diretório de trabalho isolado e vazio para o Supabase CLI. O `supabase/config.toml`
do repositório é do OAuth local e não serve para o projeto hospedado.

```bash
D=$(mktemp -d)
node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --check-sql > "$D/check.sql"
supabase db query --linked --project-ref mmewkphsrnttkzvpyddv --workdir "$D" -f "$D/check.sql"
```

Esperado: contagem por tipo e coluna. Em 10/12/2026 eram 60 OPs `corte` na coluna Corte. Mostre a contagem ao
usuário.

- [ ] **Passo 3: aplicar (só com a autorização explícita do usuário)**

```bash
node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --emit-sql "$D/concluir-ops.sql"
supabase db query --linked --project-ref mmewkphsrnttkzvpyddv --workdir "$D" -f "$D/concluir-ops.sql"
```

Depois, repetir o Passo 2. Esperado: nenhuma linha.

Quando aplicar: a correção não depende do deploy do código e pode rodar antes. Rode-a quando o usuário autorizar.
