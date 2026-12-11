# Chamados nº 3 e 4: motivo do botão e tela inicial — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** o quadro passa a dizer por que um card não tem o botão de passar, o Operador entra no Kanban de OPs
depois do login, e a tela de usuários mostra o vínculo de cada login com um funcionário.

**Arquitetura:**
- `homePath` (`src/lib/permissions.ts`) passa a receber as permissões e as páginas desativadas, e escolhe a primeira
  tela que o papel abre. O login usa as permissões que a resposta do login já traz.
- As regras do quadro (`src/lib/pcp/kanban-rules.ts`) montam a frase de recusa com o nome das equipes. O repositório
  devolve essa frase em `allowed.moveBlocked`, e a tela só a mostra.
- A tela de usuários lê a Engenharia uma vez e cruza o funcionário com o login por uma função pura.

**Tecnologias:** Next.js 15 (App Router), TypeScript, PostgreSQL (`pg`), Vitest e `node --test` para a integração com
PostgreSQL.

Desenho aprovado: [2026-12-11-chamados-3-4-dicas-design.md](../specs/2026-12-11-chamados-3-4-dicas-design.md).

## Restrições globais

- Nenhuma dependência nova.
- O repositório é público: nada de dado pessoal. Os testes usam valores sintéticos.
- Textos para o usuário em português do Brasil, no tom das mensagens do quadro.
- `npm run lint` não pode passar de 0 erros e 28 avisos. `npm run typecheck:ci` não pode passar de 25 diagnósticos.
- **Chamado nº 6:** o quadro faz no máximo 8 consultas, e o mover numa fase comum no máximo 9. `loadPeople` continua
  numa consulta só.
- **Frases exatas:**
  - uma equipe: `Só o líder da equipe {nome} passa este card.`;
  - mais de uma, em ordem alfabética: `Só o líder das equipes {A}, {B} ou {C} passa este card.`;
  - nenhuma equipe aberta com líder na operação:
    `Nenhuma equipe com líder cuida desta fase. O administrador cadastra a equipe em Engenharia > Equipes.`;
  - aviso sem vínculo: `Seu usuário não está vinculado a um funcionário, por isso o quadro não mostra botões para
    você. O administrador faz o vínculo em Engenharia > Funcionários.`;
  - nota da matriz: `Os botões do Kanban de OPs não vêm daqui: quem move, inicia e finaliza é decidido pelo vínculo
    com o funcionário e pela liderança das equipes, em Engenharia.`
- **Tela inicial:** `/producao/quadro` para Produção e Operador, `/vendas?tab=dashboard` para os demais. Se o papel
  não abre a preferida, vai para a primeira página que abre na ordem de `pagePermissions`, sem contar `/perfil`. Se
  nenhuma abrir, `/perfil`.

## Arquivos

| Arquivo | Tarefa | O que muda |
| --- | --- | --- |
| `src/lib/permissions.ts` | 1 | `homePath(role, permissions, inactivePages)` |
| `src/contexts/AuthContext.tsx` | 1 | `login()` devolve `permissions` e `inactivePages` |
| `src/app/login/page.tsx` | 1 | usa as permissões do login |
| `src/app/perfil/PerfilPageClient.tsx` | 1 | passa as permissões do contexto |
| `tests/access/home-path.test.ts` | 1 | novo |
| `src/lib/pcp/kanban-rules.ts` | 2 | `KanbanTeam.name`, `leaderOnlyMessage` |
| `src/server/persistence/postgres-pcp-kanban.ts` | 2 e 3 | nome da equipe em `loadPeople`; `allowed.moveBlocked` |
| `tests/operations/pcp-kanban-rules.test.ts` | 2 | nomes nas equipes e testes da frase |
| `tests/postgres/pcp-engineering.integration.ts` | 2 e 3 | frase nova no grupo; `moveBlocked` no quadro |
| `src/server/persistence/pcp-kanban-contract.ts` | 3 | `allowed.moveBlocked` |
| `tests/operations/board-selection.test.ts` | 3 | `moveBlocked: null` na fixture |
| `src/app/producao/quadro/BoardClient.tsx` | 3 | linha do motivo e aviso de vínculo |
| `src/app/configuracoes/worker-links.ts` | 4 | novo: `workerLinks` |
| `tests/access/worker-links.test.ts` | 4 | novo |
| `src/app/configuracoes/page.tsx` | 4 | coluna "Funcionário" e nota da matriz |

---

### Tarefa 1: tela inicial pela permissão do papel

**Arquivos:**
- Modificar: `src/lib/permissions.ts`
- Modificar: `src/contexts/AuthContext.tsx` (função `login`)
- Modificar: `src/app/login/page.tsx` (redirecionamento depois do login)
- Modificar: `src/app/perfil/PerfilPageClient.tsx` (redirecionamento depois da troca de senha)
- Criar: `tests/access/home-path.test.ts`

**Interfaces:**
- Produz: `homePath(role: string | undefined, permissions?: Record<string, string[]>, inactivePages?: readonly string[]): string`.
  Sem os dois últimos argumentos, usa `pagePermissions` e nenhuma página desativada.
- Produz: `login()` do `AuthContext` devolve também `permissions?: Record<string, string[]>` e
  `inactivePages?: string[]` quando `success` é `true`.

- [ ] **Passo 1: escrever o teste que falha**

Criar `tests/access/home-path.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { homePath, pagePermissions } from '@/lib/permissions';

// Tabela em que só o administrador abre as páginas: nenhum outro papel tem para onde ir.
const soAdmin = Object.fromEntries(Object.keys(pagePermissions).map(page => [page, ['Administrador']]));

describe('tela inicial depois do login (chamados nº 3 e 4)', () => {
  it('leva cada papel à tela preferida quando ele a abre', () => {
    expect(homePath('Operador')).toBe('/producao/quadro');
    expect(homePath('Produção')).toBe('/producao/quadro');
    expect(homePath('Administrador')).toBe('/vendas?tab=dashboard');
    expect(homePath('Vendedor')).toBe('/vendas?tab=dashboard');
  });
  it('sem o quadro, o Operador vai para a primeira página que abre, na ordem da tabela', () => {
    const semQuadro = { ...pagePermissions, '/producao/quadro': ['Administrador', 'Produção'] };
    expect(homePath('Operador', semQuadro)).toBe('/producao');
  });
  it('a página preferida desativada também leva à primeira que o papel abre', () => {
    expect(homePath('Vendedor', pagePermissions, ['/vendas'])).toBe('/produtos');
    expect(homePath('Administrador', pagePermissions, ['/vendas'])).toBe('/producao');
    expect(homePath('Operador', pagePermissions, ['/producao/quadro'])).toBe('/producao');
  });
  it('a Produção usa a tabela do código, e não a das configurações', () => {
    expect(homePath('Produção', soAdmin)).toBe('/producao/quadro');
  });
  it('papel sem nenhuma página vai para o perfil', () => {
    expect(homePath('Vendedor', soAdmin)).toBe('/perfil');
    expect(homePath(undefined)).toBe('/perfil');
  });
});
```

- [ ] **Passo 2: rodar o teste e ver que falha**

Rodar: `npx vitest run tests/access/home-path.test.ts`

Esperado: falha. `homePath('Operador')` devolve `/vendas?tab=dashboard`, e `homePath(undefined)` também.

- [ ] **Passo 3: implementar `homePath`**

Em `src/lib/permissions.ts`, apagar as duas linhas atuais:

```ts
/** Primeira tela depois do login. */
export const homePath = (role: string | undefined) => (role === PRODUCTION_ROLE ? '/producao/quadro' : '/vendas?tab=dashboard');
```

e acrescentar, logo depois do fechamento de `pagePermissions` (a linha `};` que encerra o objeto):

```ts
/**
 * Primeira tela depois do login (chamados nº 3 e 4): a preferida do papel, se ele a abre; senão, a primeira página
 * que ele abre na ordem de `pagePermissions`; senão, o perfil. "Abre" segue `canAccessPage`
 * (`src/server/access/policy.ts`): página conhecida e ativa, e o papel na lista dela, ou Administrador. Os papéis de
 * acesso fixo usam a tabela do código, e não a das configurações.
 */
export function homePath(role: string | undefined, permissions: Record<string, string[]> = pagePermissions,
  inactivePages: readonly string[] = []): string {
  const table = role !== undefined && FIXED_ACCESS_ROLES.includes(role) ? pagePermissions : permissions;
  const opens = (href: string) => {
    const page = href.split('?')[0];
    return Object.hasOwn(pagePermissions, page) && !inactivePages.includes(page)
      && (role === 'Administrador' || (role !== undefined && (table[page]?.includes(role) ?? false)));
  };
  const preferred = role === PRODUCTION_ROLE || role === 'Operador' ? '/producao/quadro' : '/vendas?tab=dashboard';
  if (opens(preferred)) return preferred;
  return Object.keys(pagePermissions).find(page => page !== '/perfil' && opens(page)) ?? '/perfil';
}
```

- [ ] **Passo 4: rodar o teste e ver que passa**

Rodar: `npx vitest run tests/access/home-path.test.ts`

Esperado: 5 testes passando.

- [ ] **Passo 5: o login devolve as permissões**

Em `src/contexts/AuthContext.tsx`, o tipo de retorno de `login` aparece duas vezes: na interface `AuthContextType` e
na declaração da função `login` (`const login = useCallback(async (…): Promise<…> => {`). Nas duas, trocar:

```ts
Promise<{ success: boolean; mustChangePassword?: boolean; role?: string; error?: string }>
```

por:

```ts
Promise<{ success: boolean; mustChangePassword?: boolean; role?: string; permissions?: Record<string, string[]>; inactivePages?: string[]; error?: string }>
```

Depois, na função `login`, trocar o retorno de sucesso:

```ts
            return {
                success: true,
                mustChangePassword: data.user?.mustChangePassword,
                role: data.user?.role,
            };
```

por:

```ts
            return {
                success: true,
                mustChangePassword: data.user?.mustChangePassword,
                role: data.user?.role,
                // A tela inicial depende das permissões do papel (chamados nº 3 e 4).
                permissions: data.permissions || pagePermissions,
                inactivePages: data.inactivePages || [],
            };
```

- [ ] **Passo 6: login e perfil usam as permissões**

Em `src/app/login/page.tsx`, trocar:

```ts
            router.push(next || homePath(result.role));
```

por:

```ts
            router.push(next || homePath(result.role, result.permissions, result.inactivePages));
```

Em `src/app/perfil/PerfilPageClient.tsx`, trocar:

```ts
    const { user, updateUser, refreshPermissions } = useAuth();
```

por:

```ts
    const { user, updateUser, refreshPermissions, permissions, inactivePages } = useAuth();
```

e trocar:

```ts
                else if (data.user?.role === PRODUCTION_ROLE) router.replace(homePath(PRODUCTION_ROLE));
```

por:

```ts
                else if (data.user?.role === PRODUCTION_ROLE) router.replace(homePath(PRODUCTION_ROLE, permissions, inactivePages));
```

- [ ] **Passo 7: conferir lint, tipos e testes**

Rodar:

```bash
npx eslint src/lib/permissions.ts src/contexts/AuthContext.tsx src/app/login/page.tsx src/app/perfil/PerfilPageClient.tsx tests/access/home-path.test.ts && npm run typecheck:ci && npx vitest run tests/access/home-path.test.ts tests/access/policy.test.ts
```

Esperado: eslint sem erros, typecheck com no máximo 25 diagnósticos, os dois arquivos de teste verdes.

- [ ] **Passo 8: commit**

```bash
git add src/lib/permissions.ts src/contexts/AuthContext.tsx src/app/login/page.tsx src/app/perfil/PerfilPageClient.tsx tests/access/home-path.test.ts
git commit -m "fix(acesso): Operador entra no Kanban de OPs e ninguém cai em página proibida (chamados nº 3 e 4)"
```

---

### Tarefa 2: a recusa cita a equipe que passa o card

**Arquivos:**
- Modificar: `src/lib/pcp/kanban-rules.ts` (`KanbanTeam`, `moveError`, `repeatedMoveError`)
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts` (`loadPeople`)
- Modificar: `tests/operations/pcp-kanban-rules.test.ts`
- Modificar: `tests/postgres/pcp-engineering.integration.ts` (teste "passar partes em grupo para o Corte com um
  crachá, tudo ou nada (chamado nº 7)")

**Interfaces:**
- Produz: `KanbanTeam = { name: string; leaderId: string | null; memberIds: string[]; operationIds: string[] }`.
- Produz: `leaderOnlyMessage(teams: readonly KanbanTeam[], operationId: string | null): string`, exportada.
- `moveError` e `repeatedMoveError` mantêm a assinatura. Só a frase de recusa por liderança muda.

- [ ] **Passo 1: dar nome às equipes da fixture e escrever os testes que falham**

Em `tests/operations/pcp-kanban-rules.test.ts`:

1. Acrescentar `leaderOnlyMessage` à lista de imports de `@/lib/pcp/kanban-rules` (em ordem alfabética, depois de
   `isCorteMother`).
2. Trocar a fixture das equipes:

```ts
const teams: KanbanTeam[] = [
  { leaderId: 'lider', memberIds: ['lider', 'dobrador1', 'dobrador2'], operationIds: ['op-s2'] },
  { leaderId: 'lider', memberIds: ['lider'], operationIds: ['op-s1', 'op-s3'] },
];
```

por:

```ts
const teams: KanbanTeam[] = [
  { name: 'Dobra', leaderId: 'lider', memberIds: ['lider', 'dobrador1', 'dobrador2'], operationIds: ['op-s2'] },
  { name: 'Conferência', leaderId: 'lider', memberIds: ['lider'], operationIds: ['op-s1', 'op-s3'] },
];
```

3. Acrescentar no fim do arquivo:

```ts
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
```

- [ ] **Passo 2: rodar e ver que falha**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`

Esperado: falha. `leaderOnlyMessage` não existe, e a frase antiga é
"Só o líder da equipe desta fase pode passar o card adiante.".

- [ ] **Passo 3: implementar a frase nas regras**

Em `src/lib/pcp/kanban-rules.ts`:

1. Trocar:

```ts
export type KanbanTeam = { leaderId: string | null; memberIds: string[]; operationIds: string[] };
```

por:

```ts
export type KanbanTeam = { name: string; leaderId: string | null; memberIds: string[]; operationIds: string[] };
```

2. Logo depois da constante `leadsWorker`, acrescentar:

```ts
/**
 * Recusa de quem não lidera a fase (chamados nº 3 e 4): cita as equipes abertas com líder que cuidam da operação,
 * para o quadro dizer quem passa o card em vez de só esconder o botão.
 */
export function leaderOnlyMessage(teams: readonly KanbanTeam[], operationId: string | null): string {
  const names = operationId === null ? [] : [...new Set(teams
    .filter(t => t.leaderId !== null && t.operationIds.includes(operationId))
    .map(t => t.name))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (names.length === 0) return 'Nenhuma equipe com líder cuida desta fase. O administrador cadastra a equipe em Engenharia > Equipes.';
  if (names.length === 1) return `Só o líder da equipe ${names[0]} passa este card.`;
  return `Só o líder das equipes ${names.slice(0, -1).join(', ')} ou ${names.at(-1)} passa este card.`;
}
```

3. Em `moveError`, trocar:

```ts
  if (!reference || !leadsOperation(actor, teams, reference.operationId)) {
    return 'Só o líder da equipe desta fase pode passar o card adiante.';
  }
  return null;
```

por:

```ts
  if (!reference || !leadsOperation(actor, teams, reference.operationId)) {
    return leaderOnlyMessage(teams, reference?.operationId ?? null);
  }
  return null;
```

4. Em `repeatedMoveError`, trocar:

```ts
  return reference && leadsOperation(actor, teams, reference.operationId) ? null : 'Só o líder da equipe desta fase pode passar o card adiante.';
```

por:

```ts
  return reference && leadsOperation(actor, teams, reference.operationId) ? null : leaderOnlyMessage(teams, reference?.operationId ?? null);
```

- [ ] **Passo 4: o repositório lê o nome das equipes**

Em `src/server/persistence/postgres-pcp-kanban.ts`, na função `loadPeople`:

1. Trocar:

```ts
      coalesce((select json_agg(json_build_object('leader_id', t.leader_id,
```

por:

```ts
      coalesce((select json_agg(json_build_object('name', t.name, 'leader_id', t.leader_id,
```

2. Trocar o tipo:

```ts
    workers: Row[]; teams: { leader_id: string | null; member_ids: string[]; operation_ids: string[] }[];
```

por:

```ts
    workers: Row[]; teams: { name: string; leader_id: string | null; member_ids: string[]; operation_ids: string[] }[];
```

3. Trocar:

```ts
  const teams: KanbanTeam[] = row.teams.map(t => ({
    leaderId: t.leader_id ?? null, memberIds: t.member_ids.map(String), operationIds: t.operation_ids.map(String) }));
```

por:

```ts
  const teams: KanbanTeam[] = row.teams.map(t => ({ name: String(t.name),
    leaderId: t.leader_id ?? null, memberIds: t.member_ids.map(String), operationIds: t.operation_ids.map(String) }));
```

- [ ] **Passo 5: rodar os testes de regra e ver que passam**

Rodar: `npx vitest run tests/operations/pcp-kanban-rules.test.ts`

Esperado: todos verdes. Os testes antigos que conferem `/líder/` continuam passando, porque as três frases novas têm
"líder".

- [ ] **Passo 6: atualizar a frase esperada no teste de grupo do PostgreSQL**

Em `tests/postgres/pcp-engineering.integration.ts`, no teste "passar partes em grupo para o Corte com um crachá, tudo
ou nada (chamado nº 7)", a recusa de quem não lidera ainda espera a frase antiga. Qual equipe cuida dessa operação
depende do que os testes anteriores do arquivo cadastraram. Por isso o teste confere o formato do grupo e aceita as
três frases novas. Trocar:

```ts
    { message: new RegExp(`^OP ${await label(firstOfAb)}: Só o líder da equipe desta fase pode passar o card adiante\\. Nada foi gravado\\.$`) });
```

por:

```ts
    { message: new RegExp(`^OP ${await label(firstOfAb)}: (Só o líder da equipe .+ passa este card|Só o líder das equipes .+ passa este card|Nenhuma equipe com líder cuida desta fase\\. O administrador cadastra a equipe em Engenharia > Equipes)\\. Nada foi gravado\\.$`) });
```

- [ ] **Passo 7: rodar a integração com PostgreSQL**

Rodar (precisa do Docker):

```bash
npm run test:postgres > /tmp/t34-2.log 2>&1; grep -nE "^not ok|^# (tests|pass|fail)" /tmp/t34-2.log
```

Esperado: nenhum `not ok` de `pcp-engineering.integration.ts`. Se aparecer falha em outro arquivo, abrir o log e
conferir se é instabilidade de conexão ou de serialização sem relação com esta tarefa. Se for, rodar de novo e
relatar.

- [ ] **Passo 8: conferir lint e tipos**

Rodar:

```bash
npx eslint src/lib/pcp/kanban-rules.ts src/server/persistence/postgres-pcp-kanban.ts tests/operations/pcp-kanban-rules.test.ts && npm run typecheck:ci
```

Esperado: eslint sem erros, typecheck com no máximo 25 diagnósticos.

- [ ] **Passo 9: commit**

```bash
git add src/lib/pcp/kanban-rules.ts src/server/persistence/postgres-pcp-kanban.ts tests/operations/pcp-kanban-rules.test.ts tests/postgres/pcp-engineering.integration.ts
git commit -m "feat(pcp): recusa do quadro cita a equipe que passa o card (chamados nº 3 e 4)"
```

---

### Tarefa 3: o card mostra o motivo, e o quadro avisa a falta de vínculo

**Arquivos:**
- Modificar: `src/server/persistence/pcp-kanban-contract.ts` (`BoardCard.allowed`)
- Modificar: `src/server/persistence/postgres-pcp-kanban.ts` (montagem de `allowed` na leitura do quadro)
- Modificar: `tests/operations/board-selection.test.ts` (fixture de `allowed`)
- Modificar: `tests/postgres/pcp-engineering.integration.ts` (teste "Kanban de OPs: líder move, membro executa,
  perda reduz a quantidade e o card chega a Concluído")
- Modificar: `src/app/producao/quadro/BoardClient.tsx`

**Interfaces:**
- Consome: `moveError` com a frase da Tarefa 2.
- Produz: `BoardCard['allowed']['moveBlocked']: string | null`. É a frase de `moveError` quando o card tem próxima
  coluna e o usuário não pode movê-lo. Nos outros casos é `null`.

- [ ] **Passo 1: escrever a asserção que falha no PostgreSQL**

Em `tests/postgres/pcp-engineering.integration.ts`, no teste "Kanban de OPs: líder move, membro executa, perda reduz a
quantidade e o card chega a Concluído", logo depois de:

```ts
  assert.equal(c.allowed.moveTo, check.phaseId);
```

acrescentar:

```ts
  // Chamados nº 3 e 4: quem não lidera a fase vê o motivo no lugar do botão; quem lidera, não.
  assert.equal(c.allowed.moveBlocked, null);
  const seenByOutsider = (await kanban.board(outsider)).data.cards.find(x => x.id === orderId)!;
  assert.equal(seenByOutsider.allowed.moveTo, null);
  assert.match(seenByOutsider.allowed.moveBlocked ?? '', /^Só o líder (da equipe|das equipes) .*Equipe K.* passa este card\.$/);
```

- [ ] **Passo 2: rodar e ver que falha**

Rodar:

```bash
npm run test:postgres > /tmp/t34-3-red.log 2>&1; grep -nE "^not ok|moveBlocked" /tmp/t34-3-red.log
```

Esperado: o teste "Kanban de OPs: líder move…" falha, porque `moveBlocked` não existe (é `undefined`, e não `null`).

- [ ] **Passo 3: o contrato e o repositório devolvem o motivo**

Em `src/server/persistence/pcp-kanban-contract.ts`, dentro de `allowed`, logo depois da linha
`moveTo: string | null; start: …; finishStepId: string | null;`, acrescentar:

```ts
    /** Por que o card não passa adiante, quando há próxima coluna mas o usuário não pode movê-lo (chamados nº 3 e 4). */
    moveBlocked: string | null;
```

Em `src/server/persistence/postgres-pcp-kanban.ts`, na leitura do quadro, logo depois de:

```ts
          const target = nextColumn(state);
```

acrescentar:

```ts
          // Chamados nº 3 e 4: a recusa vira o motivo mostrado no card, em vez de só esconder o botão.
          const moveRefusal = target ? moveError(state, target, people.kanbanActor, people.teams) : null;
```

e, dentro de `allowed`, trocar:

```ts
              moveTo: target && !moveError(state, target, people.kanbanActor, people.teams) ? target : null,
```

por:

```ts
              moveTo: target && !moveRefusal ? target : null,
              moveBlocked: moveRefusal,
```

Em `tests/operations/board-selection.test.ts`, na fixture de `allowed`, trocar:

```ts
  ({ moveTo: null, start: null, finishStepId: null, pauseStepId: null, resumeStepId: null, close: false, setUrgent: false, ...over });
```

por:

```ts
  ({ moveTo: null, moveBlocked: null, start: null, finishStepId: null, pauseStepId: null, resumeStepId: null, close: false, setUrgent: false, ...over });
```

- [ ] **Passo 4: rodar e ver que passa**

Rodar:

```bash
npm run test:postgres > /tmp/t34-3-green.log 2>&1; grep -nE "^not ok|^# (tests|pass|fail)" /tmp/t34-3-green.log
```

Esperado: nenhum `not ok` de `pcp-engineering.integration.ts`. Isso inclui as asserções de no máximo 8 consultas na
leitura do quadro e 9 no mover.

- [ ] **Passo 5: a tela mostra o motivo e o aviso**

Em `src/app/producao/quadro/BoardClient.tsx`:

1. No import de `lucide-react`, acrescentar `Lock` em ordem alfabética, entre `Loader2` e `LogOut`.
2. Depois do import de `Checkbox`, acrescentar:

```ts
import { Alert, AlertDescription } from '@/components/ui/alert';
```

3. Em `CardView`, logo depois do bloco que mostra o botão de passar (o que começa com `{card.allowed.moveTo && (` e
   termina no `)}` depois de `</Button>`), acrescentar:

```tsx
      {!card.allowed.moveTo && card.allowed.moveBlocked && (
        <p className="flex items-start gap-1 text-xs text-muted-foreground">
          <Lock className="mt-0.5 h-3 w-3 shrink-0" />{card.allowed.moveBlocked}
        </p>
      )}
```

4. No subtítulo do quadro, trocar:

```tsx
              {board.actorWorker ? <>Você age como <strong>{board.actorWorker.name}</strong>.</> : 'Seu usuário não está vinculado a um funcionário: só administradores agem sem vínculo.'}
              {' '}O card só passa de fase quando a OS terminou, e quem passa é o líder da fase. Nas colunas de operação, o card entra com o crachá de quem executa. Ao finalizar a última OS, a OP vai sozinha para Concluído.
```

por:

```tsx
              {board.actorWorker && <>Você age como <strong>{board.actorWorker.name}</strong>.{' '}</>}
              O card só passa de fase quando a OS terminou, e quem passa é o líder da fase. Nas colunas de operação, o card entra com o crachá de quem executa. Ao finalizar a última OS, a OP vai sozinha para Concluído.
```

5. Logo depois do `</div>` que fecha o cabeçalho do quadro (o `div` com
   `className="flex flex-wrap items-end justify-between gap-3"`, que contém o `<h1>` e a busca), acrescentar:

```tsx
        {!board.actorWorker && user?.role !== 'Administrador' && (
          // Chamados nº 3 e 4: sem vínculo, o quadro não mostra botões; o aviso diz por quê e onde resolver.
          <Alert>
            <AlertDescription>
              Seu usuário não está vinculado a um funcionário, por isso o quadro não mostra botões para você. O administrador faz o vínculo em Engenharia &gt; Funcionários.
            </AlertDescription>
          </Alert>
        )}
```

`user` já vem de `const { user } = useAuth();` no mesmo componente (é o que define `leaderTerminal`).

- [ ] **Passo 6: conferir lint, tipos e testes da tela**

Rodar:

```bash
npx eslint src/server/persistence src/app/producao/quadro tests/operations/board-selection.test.ts && npm run typecheck:ci && npx vitest run tests/operations/board-selection.test.ts tests/operations/pcp-kanban-rules.test.ts tests/operations/production-kanban-operations.test.ts
```

Esperado: eslint sem erros, typecheck com no máximo 25 diagnósticos, os três arquivos verdes.

- [ ] **Passo 7: commit**

```bash
git add src/server/persistence/pcp-kanban-contract.ts src/server/persistence/postgres-pcp-kanban.ts tests/operations/board-selection.test.ts tests/postgres/pcp-engineering.integration.ts src/app/producao/quadro/BoardClient.tsx
git commit -m "feat(pcp): card mostra por que não passa, e o quadro avisa a falta de vínculo (chamados nº 3 e 4)"
```

---

### Tarefa 4: tela de usuários mostra o vínculo com o funcionário

**Arquivos:**
- Criar: `src/app/configuracoes/worker-links.ts`
- Criar: `tests/access/worker-links.test.ts`
- Modificar: `src/app/configuracoes/page.tsx`

**Interfaces:**
- Consome: `getEngineering(): Promise<EngineeringSnapshot>` de `src/services/engineering-service.ts`, e os tipos
  `Worker` e `WorkTeam` de `src/server/persistence/pcp-engineering-contract.ts`.
- Produz: `type WorkerLink = { workerName: string; active: boolean; leads: string[] }` e
  `workerLinks(snapshot: Pick<EngineeringSnapshot, 'teams' | 'workers'>): Map<string, WorkerLink>`, por id de usuário.

- [ ] **Passo 1: escrever o teste que falha**

Criar `tests/access/worker-links.test.ts`:

```ts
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
```

- [ ] **Passo 2: rodar e ver que falha**

Rodar: `npx vitest run tests/access/worker-links.test.ts`

Esperado: falha, porque `@/app/configuracoes/worker-links` não existe.

- [ ] **Passo 3: implementar `workerLinks`**

Criar `src/app/configuracoes/worker-links.ts`:

```ts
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
```

- [ ] **Passo 4: rodar e ver que passa**

Rodar: `npx vitest run tests/access/worker-links.test.ts`

Esperado: 3 testes passando.

- [ ] **Passo 5: coluna "Funcionário" e nota da matriz**

Em `src/app/configuracoes/page.tsx`:

1. Depois do import de `@/services/app-settings-service`, acrescentar:

```ts
import { getEngineering } from '@/services/engineering-service';
import { workerLinks, type WorkerLink } from './worker-links';
```

2. Logo depois de `const [inactivePages, setInactivePages] = React.useState<string[]>([]);`, acrescentar:

```ts
    // Vínculo de cada login com um funcionário e as equipes que ele lidera (chamados nº 3 e 4).
    const [links, setLinks] = React.useState<Map<string, WorkerLink>>(new Map());
```

3. Em `fetchInitialData`, logo depois de `setIsLoading(true);`, acrescentar:

```ts
        // Leitura à parte: se a Engenharia falhar, a coluna fica com "—" e o resto da página funciona.
        getEngineering().then(snapshot => setLinks(workerLinks(snapshot))).catch(() => setLinks(new Map()));
```

4. Na descrição do card "Permissões por Função", trocar o texto:

```
Defina o que cada função pode ver e fazer no sistema. Administradores acessam todas as páginas ativas. Produção (contas de crachá) vê só o quadro de OPs, o perfil e os próprios reportes, e não muda aqui.
```

por:

```
Defina o que cada função pode ver e fazer no sistema. Administradores acessam todas as páginas ativas. Produção (contas de crachá) vê só o quadro de OPs, o perfil e os próprios reportes, e não muda aqui. Os botões do Kanban de OPs não vêm daqui: quem move, inicia e finaliza é decidido pelo vínculo com o funcionário e pela liderança das equipes, em Engenharia.
```

5. No cabeçalho da tabela de usuários, trocar:

```tsx
                                    <TableHead>Função</TableHead>
                                    <TableHead>Ativo</TableHead>
```

por:

```tsx
                                    <TableHead>Função</TableHead>
                                    <TableHead>Funcionário</TableHead>
                                    <TableHead>Ativo</TableHead>
```

6. Nas duas linhas de estado da tabela de usuários (a de carregamento e a de lista vazia), trocar `colSpan={5}` por
   `colSpan={6}`. Há exatamente duas ocorrências de `colSpan={5}` no arquivo.

7. Na linha de cada usuário, entre a célula da função (a que termina com `</Select>` e `</TableCell>`) e a célula do
   `Switch` de ativo, acrescentar:

```tsx
                                                <TableCell>
                                                    {(() => {
                                                        const link = links.get(user.id);
                                                        if (!link) return <span className="text-muted-foreground">—</span>;
                                                        return (
                                                            <div className="text-sm">
                                                                <div>{link.workerName}{!link.active && <span className="text-muted-foreground"> (inativo)</span>}</div>
                                                                {link.leads.length > 0 && <div className="text-xs text-muted-foreground">Líder de: {link.leads.join(', ')}</div>}
                                                            </div>
                                                        );
                                                    })()}
                                                </TableCell>
```

- [ ] **Passo 6: conferir lint, tipos e testes**

Rodar:

```bash
npx eslint src/app/configuracoes tests/access/worker-links.test.ts && npm run typecheck:ci && npx vitest run tests/access/worker-links.test.ts
```

Esperado: eslint sem erros, typecheck com no máximo 25 diagnósticos, teste verde.

- [ ] **Passo 7: commit**

```bash
git add src/app/configuracoes/worker-links.ts src/app/configuracoes/page.tsx tests/access/worker-links.test.ts
git commit -m "feat(acesso): tela de usuários mostra o funcionário vinculado e as equipes lideradas (chamados nº 3 e 4)"
```

---

### Verificação final

- [ ] **Passo 1:** rodar as suítes completas: `npm run lint`, `npm run typecheck:ci`, `npm run test:vitest` (com Java
  21 no `PATH`, por causa do emulador do Firestore) e `npm run test:postgres`.
- [ ] **Passo 2:** conferir os limites: lint com 0 erros e no máximo 28 avisos, typecheck com no máximo 25
  diagnósticos, nenhuma falha em `pcp-engineering.integration.ts`.
- [ ] **Passo 3:** abrir o PR contra `main`, descrevendo o que mudou, o que foi verificado e que não há migration nem
  integração externa afetada.
