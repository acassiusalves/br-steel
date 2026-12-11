# Chamado nº 7: passar e finalizar partes em grupo — desenho

Data: 10/12/2026. Chamado nº 7 (melhoria), aberto em 07/12/2026. O contexto está no
[diagnóstico dos chamados de 07/12](../plans/2026-12-10-chamados-kanban-diagnostico.md), seção "Nº 7".

## O que o chamado pede

> "Os Cards descritos como 'parte de OP' poderiam ter uma caixa de seleção no topo do card para serem movimentados para
> o corte em grupo sob o mesmo número de crachá, pois várias partes diferentes de vários produtos são cortadas ao
> mesmo tempo na máquina de corte."

Em 10/12/2026, o banco de produção mostrava o seguinte:

- As partes nascem em lotes: 63 em 07/12 e 63 em 13/11. Eram 130 partes ao todo, 60 delas concluídas.
- O roteiro das partes novas tem uma OS só, a de Corte. A coluna Corte pede crachá.
- A parte vai de "A produzir" para o Corte e conclui sozinha quando a OS de Corte termina, pela regra do chamado nº 8.

Hoje, cada parte pede um crachá ao entrar no Corte. Depois, cada uma pede o seu "Finalizar".

## Decisões

1. **Passar e finalizar em grupo.**
   - Em "A produzir", o líder seleciona as partes e passa todas para o Corte com um crachá só.
   - No Corte, ele seleciona as partes e finaliza todas de uma vez.
2. **Tudo ou nada.** Se algum card do grupo for recusado, nada é gravado. A mensagem diz qual OP foi recusada e por
   quê, e a tela recarrega.
3. **A caixa de seleção fica só nos cards de parte de OP** (`parentNumber` preenchido), como o chamado pede. Os
   outros cards continuam como hoje.
4. **Finalizar em grupo é sempre sem perda e sem observação.** A parte que teve perda é finalizada sozinha, com o
   motivo, como hoje.
5. **Até 100 cards por ação.** Um lote de partes tem 63 hoje.

## Comportamento

### Regras do quadro

Nada muda nas regras de cada card. Cada card do grupo passa pelas mesmas conferências do card sozinho:

- **Passar:**
  - `moveError`: quem passa é o líder da fase ou o administrador;
  - `startError` com crachá: o funcionário está ativo e pode fazer a operação.
- **Finalizar:** `finishError` com perda zero. Pode finalizar quem iniciou a OS, o líder dele ou o administrador.
- **Mesmas consequências do card sozinho:**
  - a parte cuja última OS termina conclui na mesma gravação (nº 8);
  - a OP mãe de corte conclui quando a última parte sai do quadro (nº 9).

### Contrato (`src/server/persistence/pcp-kanban-contract.ts`)

O `KanbanRepository` ganha dois métodos:

- `moveMany(orderIds: string[], target: string, actor: BoardActor, badge: string | null)`: passa os cards para
  `target`. Numa coluna com crachá, a OS de cada card começa com o funcionário do crachá.
- `finishMany(items: { orderId: string; stepId: string }[], actor: BoardActor)`: finaliza a OS indicada em cada card,
  sem perda e sem observação.

### Repositório (`src/server/persistence/postgres-pcp-kanban.ts`)

- **O corpo de cada card sai para uma função interna**, que recebe a transação. O `move` e o `finish` de hoje passam a
  usar essas funções, sem mudar o que gravam. Os métodos de grupo chamam as mesmas funções.
- **Uma transação para o grupo todo**, por `withOperationalWrite`. Uma recusa desfaz o grupo inteiro.
- **Leituras feitas uma vez para o grupo:**
  - `loadPeople`;
  - a fase de destino (`asks_badge` e `waits`);
  - o crachá.
- **Ordem fixa de trava.** Os cards são carregados com `loadOrder(…, true)` em ordem de `id`, para dois líderes
  agindo ao mesmo tempo não se travarem.
- **Ids sem diferenciar maiúsculas.** O banco trata `A` e `a` como a mesma OP, então a lista é comparada (repetida) e
  carregada em minúsculas. O limite de 100 vem de uma constante só, `GROUP_LIMIT`, em `kanban-rules.ts`.
- **`moveMany`, nesta ordem:**
  1. Confere `moveError` de todos os cards antes de olhar o crachá. É a regra do nº 6: autorização antes de qualquer
     consulta ao crachá.
  2. Depois, confere `startError` de cada card com o funcionário do crachá.
  3. Por fim, grava cada card como o `move` de hoje: coluna, evento `move`, auditoria `pcp.moveOrder` e, quando for o
     caso, o início da OS com evento `start` e auditoria `pcp.startStep`. A saída e a entrada da coluna de espera do
     nº 10 continuam valendo.
- **Card que já está na coluna de destino** é tratado como o clique repetido do nº 6:
  - com a OS em execução pelo mesmo funcionário (`repeatedMove` = `'repeat'`), conta como certo e não grava nada;
  - nos outros casos, recusa o grupo.
- **`finishMany`:** confere `finishError` de cada card e grava cada um como o `finish` de hoje com perda zero, inclusive
  a conclusão automática dos nº 8 e 9.
- **Recusas com o número da OP.** `loadOrder` passa a ler o número da OP. A recusa de um card do grupo sai como
  "OP 0000275: {motivo}. Nada foi gravado."
- **Os dois métodos recusam a lista com card repetido.**

### Operações e rota

Em `src/server/operations/production-kanban.ts`:

- **`moveMany`:**
  - entrada `{ orderIds, target, badge }`;
  - `orderIds` é uma lista de 1 a 100 UUIDs sem repetição;
  - exige `producao:write`.
- **`finishMany`:**
  - entrada `{ items }`, com 1 a 100 pares `{ orderId, stepId }` e sem OP repetida;
  - exige `producao:write`.
- **Resposta:** as duas devolvem o quadro atualizado por `freshBoard`, como as ações de hoje.

A rota `src/app/api/operations/production-kanban/route.ts` aceita as ações `moveMany` e `finishMany`. O log de tempo de
cada requisição (`[kanban] {ação} {status} {tempo}`) já cobre as ações novas.

O serviço `src/services/production-kanban-service.ts` ganha `moveCards(orderIds, target, badge)` e
`finishSteps(items)`.

### Tela (`src/app/producao/quadro/`)

- **Caixa de seleção.** Ela aparece no topo do card de parte de OP quando o card tem uma ação de grupo:
  - passar para uma coluna que pede crachá (`allowed.moveTo` numa coluna com `asksBadge`);
  - ou finalizar (`allowed.finishStepId`).
- **Uma coluna por vez.** Marcar um card de outra coluna limpa a seleção anterior. Cards que saíram da coluna ou
  perderam a ação somem da seleção quando o quadro atualiza.
- **Barra no topo da coluna.** Com algum card marcado, aparece uma barra com:
  - "N selecionadas", "Selecionar todas" (marca até 100 cards da coluna) e "Limpar";
  - "Passar N para {coluna}", quando todas as selecionadas vão para a mesma coluna com crachá. Abre o mesmo diálogo
    do crachá, com o título "Passar N partes para {coluna}" e o botão "Passar e iniciar";
  - "Finalizar N", quando todas as selecionadas podem ser finalizadas. Abre uma confirmação: "Finalizar a OS de N
    partes, sem perda? A parte que teve perda deve ser finalizada sozinha, com o motivo."
  - Com 100 marcadas ou mais, a barra avisa "No máximo 100 por vez". Acima de 100, os botões somem até o líder
    desmarcar.
- **Regra pura dos botões.** Uma função em `src/app/producao/quadro/board-selection.ts`,
  `groupActions(board, column, selectedIds)`, devolve:
  - `selected`: os ids marcados que ainda estão na coluna e ainda têm uma ação de grupo;
  - `moveTo`: a coluna de destino comum que pede crachá, ou `null`;
  - `finish`: se todas as selecionadas podem ser finalizadas;
  - `overLimit`: se há mais de 100 marcadas. Com `overLimit`, `moveTo` é `null` e `finish` é `false`.
- **Avisos:** usam singular ou plural conforme o número ("1 parte passada", "2 partes passadas").
  - passar dá certo: "N partes passadas para {coluna} e OS iniciadas.";
  - finalizar dá certo: "N OS finalizadas e M partes concluídas.", contando no quadro devolvido as que foram para
    Concluído;
  - qualquer recusa: o aviso de erro de hoje, com a mensagem do servidor. A tela recarrega o quadro e a seleção é
    limpa.

## Testes

- **Regra pura dos botões** (`tests/operations/board-selection.test.ts`):
  - mesma coluna de destino com crachá: `moveTo` preenchido;
  - destinos diferentes ou sem crachá: `null`;
  - todas com `finishStepId`: `finish` verdadeiro;
  - card fora da coluna é descartado da seleção.
- **Integração** (`tests/postgres/pcp-engineering.integration.ts`):
  - **Passar 3 partes para o Corte com um crachá:**
    - as 3 OS começam com o funcionário;
    - cada card tem o seu evento `move`, o seu `start` e as suas auditorias.
  - **Uma parte recusada:** o grupo é recusado com o número da OP na mensagem, e nada é gravado em nenhuma das partes.
    Exemplo: uma parte que outro líder passou para o Corte com outro funcionário.
  - **Uma parte já no Corte com o mesmo funcionário:** o grupo passa, e essa parte não ganha um segundo evento.
  - **Autorização antes do crachá:** quem não lidera a fase recebe a recusa de autorização mesmo com crachá inválido.
  - **Finalizar 3 partes de uma mesma mãe em grupo:**
    - as 3 OS terminam e as 3 partes vão para Concluído;
    - a mãe conclui quando as 3 eram as últimas partes abertas.
  - **Lista com OP repetida ou com mais de 100 cards:** recusada.

## Fora do escopo

- Seleção nos cards que não são parte de OP.
- Finalizar em grupo com perda ou observação.
- Iniciar, pausar ou encerrar em grupo.

## Publicação

Não há migration. O PR segue o fluxo normal: CI, merge na `main` e deploy da Vercel.
