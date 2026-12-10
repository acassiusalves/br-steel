# Chamado nº 10: Check Q/Q Corte como coluna de espera — desenho

Data: 10/12/2026. Chamado nº 10 (melhoria), aberto em 07/12/2026. O contexto está no
[diagnóstico dos chamados de 07/12](../plans/2026-12-10-chamados-kanban-diagnostico.md), seção "Nº 10".

## O que o chamado pede

> "Check Q/Q corte é a coluna de espera para iniciar a produção semanal, ela não precisa de botão iniciar. a partir
> do momento que o card é passado para o 'Check Q/Q corte' ele já deve começar a contabilizar o tempo de espera,
> finalizando apenas quando o operador avançar o card para a próxima operação."

Hoje, na Check Q/Q Corte, alguém escolhe um funcionário, clica em "Iniciar", depois em "Finalizar", e só então passa o
card adiante. O banco exige funcionário em toda OS iniciada ou executada (`production_order_steps_timeline`), com
exceção das importadas do iApp. Em 10/12/2026 não havia card nessa coluna.

## Decisões

1. **Vale só para a Check Q/Q Corte.** As outras colunas Check Q/Q continuam como hoje.
2. **"Coluna de espera" é uma marcação por fase**, `production_phases.waits`. Outras fases podem virar espera depois
   sem mudar código. A espera vale quando a OP tem exatamente uma OS na fase. Com mais de uma OS da mesma OP na
   fase, ela se comporta como as outras: nada começa sozinho e o crachá segue o `asks_badge` da fase.
3. **A OS de espera não tem funcionário.** Ela leva a marcação `production_order_steps.waiting`, e a regra do banco
   passa a aceitar OS de espera sem funcionário. Isso exige uma migration, aplicada em produção com autorização.

## Comportamento

### Migration (`supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql`)

Tudo numa transação:

- **`production_phases.waits`:** `boolean not null default false`. A migration liga `waits` na fase de nome
  `Check Q/Q Corte`, no mesmo padrão da migration do `asks_badge`, que usa `name ilike 'check%'`.
- **`production_order_steps.waiting`:** `boolean not null default false`.
- **`production_order_steps_timeline`:** é recriada. Ela continua aceitando os casos de hoje e passa a aceitar a OS de
  espera:
  - em execução: `waiting`, `worker_id is null`, `started_at is not null` e `finished_at is null`;
  - executada: `waiting`, `worker_id is null`, `started_at` e `finished_at` preenchidos, com
    `finished_at >= started_at`.

A migration não quebra o código atual. As colunas novas têm valor padrão e a regra só fica mais permissiva. Por isso
ela é aplicada em produção **antes** do deploy do código.

### Regras puras (`src/lib/pcp/kanban-rules.ts`)

- **`KanbanStep`:** ganha `waiting?: boolean`.
- **`nextColumn`:**
  - uma OS de espera em execução na fase atual não impede o card de seguir;
  - a próxima coluna é a fase da próxima OS pendente, ignorando a OS de espera da fase atual;
  - se não sobrar OS pendente, a próxima coluna é `concluido`.
- **`finishError` e `pauseError`:** recusam a OS de espera com "A espera termina quando o card passa para a próxima
  fase."
- **`startError`:** não muda. A OS de espera já começa em execução, então não aparece como OS a iniciar.

### Repositório (`src/server/persistence/postgres-pcp-kanban.ts`)

- **`loadOrder`:** lê `waiting` de cada OS.
- **Entrada na fase de destino:** a consulta de `asks_badge` passa a ler também `waits`, na mesma consulta. Fase de
  espera não pede crachá. Se as duas marcações estiverem ligadas, vale a espera.
- **`move`:** depois de mudar a coluna do card, na mesma transação:
  1. **Saída de uma espera.** Se a fase de onde o card sai tem uma OS de espera em execução, ela é finalizada:
     - a OS fica com `status = 'executada'` e `finished_at = now()`;
     - entra um evento `finish` com `payload` `{ "automatic": true, "waiting": true }`, sem funcionário;
     - entra a auditoria `pcp.finishStep`.
  2. **Entrada numa espera.** Se a fase de destino tem `waits`, a primeira OS aberta dela começa:
     - a OS fica com `status = 'em_execucao'`, `waiting = true`, `started_at = now()` e sem funcionário;
     - entra um evento `start` com `payload` `{ "automatic": true, "waiting": true }`;
     - entra a auditoria `pcp.startStep`.
- **Quem move não muda.** Continua decidido por `moveError`: o líder da equipe da fase de origem ou o administrador.
  Saindo de "A produzir", é o líder da fase de destino.
- **`board`:**
  - `BoardStep` ganha `waiting: boolean`.
  - Numa OS de espera, `waitMinutes` soma a espera antes dela, desde o fim da OS anterior quando houver, com o tempo
    útil desde `started_at` até `finished_at` ou até agora.
  - Também na OS de espera, `runMinutes` fica `null`.
  - O total de espera do card já soma `waitMinutes`, então o tempo na coluna conta como espera, e não como execução.

### Tela (`src/app/producao/quadro/BoardClient.tsx`)

- **Linha da OS em andamento.** Na OS de espera, ela mostra
  "{operação}: aguardando desde {data e hora} · {tempo} úteis". Nas outras, continua igual.
- **Etiqueta.** A OS de espera em execução aparece como "aguardando", no chip e nos detalhes, no lugar de
  "em execução".
- **Botões.** Não há "Iniciar", "Finalizar" nem "Pausar" na OS de espera. Isso já sai das regras, porque `allowed`
  vem nulo.

### README operacional

A tabela de conferência das migrations ganha a linha `pcp_waiting_phase`, que confere as duas colunas novas e espera
o valor 2.

## Testes

**Unitários** (`tests/operations/pcp-kanban-rules.test.ts`):

- Com a OS de espera em execução, `nextColumn` aponta a próxima fase do roteiro. Se não houver próxima, aponta
  `concluido`.
- `finishError` e `pauseError` recusam a OS de espera.
- Uma OS em execução que não é de espera continua impedindo o card de seguir.

**Integração** (`tests/postgres/pcp-engineering.integration.ts`). O teste novo usa dados sintéticos e liga `waits` na
fase de check só durante o teste. Ele confere:

- o card entra na espera e a OS fica `em_execucao` e `waiting`, sem funcionário;
- o quadro mostra `waiting` e não oferece iniciar, finalizar nem pausar;
- `allowed.moveTo` aponta a próxima fase;
- o card passa para a Dobra com o crachá: a OS de espera fica `executada` e a da Dobra começa com o dobrador;
- os eventos `start` e `finish` trazem `{ automatic, waiting }` no `payload`; as auditorias não têm `payload`, então não levam a marca;
- o tempo da OS de espera vai para `waitMinutes`, e `runMinutes` fica nulo;
- a OS da fase seguinte tem a OS de espera como anterior, como nas OPs reais, e o card sai para uma fase com crachá;
- mover de novo para a coluna de espera não falha e não grava um segundo evento `start`;
- mover para Concluído uma OP cuja única OS restante é a de espera deixa a OS `executada`, com `finished_at` e evento
  `finish` com `{ automatic: true, waiting: true }`;
- enquanto a OS espera, o quadro devolve `waitMinutes` numérico e `runMinutes` nulo;
- a coluna do quadro não informa `asksBadge` quando a fase é de espera.

Os testes unitários de `waitStepOf` cobrem: uma OS aberta na fase de espera, duas OS na fase, fase sem `waits` e OS já
executada.

**Contagem de consultas.** Os testes do chamado nº 6 continuam passando. A fase usada neles não é de espera, e o
`waits` é lido na mesma consulta do `asks_badge`.

**Migration.** A suíte PostgreSQL aplica todas as migrations no banco descartável, então a nova também é testada lá.

## Aplicação em produção (com autorização)

1. **Conferir o destino.** Projeto Brsteel, PostgreSQL 17.11.
2. **Aplicar a migration.** Usar `supabase db query --linked --project-ref … -f <migration>`, como no procedimento do
   [README operacional](../../../supabase/operational/README.md).
3. **Conferir a aplicação.** Rodar a consulta `pcp_waiting_phase`, que deve dar 2, e conferir que a fase Check Q/Q
   Corte ficou com `waits = true`.
4. **Fazer o deploy do código.** Só depois da migration: PR, CI e merge.

## Fora do escopo

- **Ligar ou desligar a espera pela Engenharia.** Por enquanto a marcação muda só por SQL, como a de crachá.
- **Cards que já estão numa fase quando ela vira espera.** Seguem o fluxo de hoje até sair dela. Na Check Q/Q Corte
  não havia card em 10/12.
- **Consumo de material na Check Q/Q Corte.** É o chamado nº 11, que vai usar o fim da espera.

## Limite conhecido (chamado nº 11)

"Encerrar OP" com a espera em andamento deixa a OS de espera em execução, como já acontece com as OS comuns.

## Aceite

- O card que entra na Check Q/Q Corte começa a contar espera sozinho, sem "Iniciar" e sem funcionário.
- Ao passar o card para a próxima fase, a espera termina na mesma gravação, e o tempo aparece como espera.
- As outras colunas Check Q/Q continuam como hoje.
- `npm run lint`, `npm run typecheck:ci`, `npm run test:vitest` e `npm run test:postgres` passam, sem aumento de
  baseline.
