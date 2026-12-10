# Chamado nº 8: a OP vai sozinha para Concluído — desenho

Data: 10/12/2026. Chamados: nº 8 (melhoria) e nº 5 (erro). O contexto está no
[diagnóstico dos chamados de 07/12](../plans/2026-12-10-chamados-kanban-diagnostico.md), seção "Nº 5 e nº 8".

## Problema

Hoje, quando a última OS do roteiro termina, a OP fica parada na coluna até o líder da fase clicar em "Passar para
Concluído". Isso trava a fábrica de duas formas:

- O operador que finaliza a OS não é o líder e não vê o botão. Foi o chamado nº 5.
- Em 10/12/2026 havia **60 partes de OP** paradas na coluna Corte com a OS "Cortar" executada. Nenhuma OP tinha
  chegado a Concluído. Nenhuma outra OP estava nessa situação.

## Decisões

1. **Vale para todas as OPs.** Qualquer OP conclui sozinha quando a OS finalizada é a última que faltava no roteiro.
   - Nas partes de OP, essa OS é "Cortar".
   - Nas OPs semanais, é "Embalar", depois de "Check Q/Q Limpeza". O líder da Embalagem deixa de passar o card para
     Concluído. A conferência de qualidade continua nas colunas Check Q/Q do roteiro.
2. **A conclusão acontece no servidor, na mesma transação que finaliza a OS.** Não há gatilho no banco nem chamada
   extra da tela.
3. **As 60 partes já paradas são liberadas por um script de correção.** O script gera SQL, que é aplicado uma vez
   pela linha de comando do Supabase, só com autorização.

## Comportamento

### Regra

`finishCompletesOrder(order, stepId)` entra em `src/lib/pcp/kanban-rules.ts`, sem acesso a banco. A função devolve
`true` quando, com a OS `stepId` executada, todas as OS da OP ficam executadas. Ela não decide quem pode finalizar.
Isso continua com `finishError`.

### Finalizar a OS (`finish` em `src/server/persistence/postgres-pcp-kanban.ts`)

Nada muda até a gravação da OS: validação, perda e fechamento da pausa continuam como estão. Se
`finishCompletesOrder` for verdadeira, a mesma transação também:

- grava `status = 'concluido'`, `phase_id = null` e `updated_at = now()` na OP;
- grava um evento `move` com:
  - `from_column`: a coluna do card antes da conclusão, isto é, `columnOf(order)`;
  - `to_column`: `concluido`;
  - `worker_id`: o funcionário da OS finalizada;
  - `user_id`: o usuário da sessão;
  - `payload`: `{ "automatic": true }`;
- grava a auditoria `pcp.moveOrder` com alvo `pcp.orders` e o id da OP.

Na ordem dos eventos, `finish` e `move` têm o mesmo `created_at`. A lista ordenada por `created_at, kind` mostra
`finish` antes de `move`.

Quem pode finalizar continua sendo o mesmo: quem iniciou a OS, o líder dele na operação ou o administrador. Por isso a
conclusão não exige mais a liderança da fase.

Um "Passar para Concluído" repetido sobre uma OP já concluída cai no movimento repetido do chamado nº 6. Ele devolve
sucesso sem gravar quando o usuário é o administrador, o líder da fase de origem ou quem fez o último movimento.

### Tela (`src/app/producao/quadro/BoardClient.tsx`)

O quadro devolvido pela gravação já mostra o card em Concluído. Isso vem do chamado nº 6. O aviso da finalização muda
conforme o resultado:

- se o card voltou na coluna `concluido`: "OS finalizada e OP concluída.";
- senão: "OS finalizada.", como hoje.

### Script de correção (`scripts/pcp-concluir-ops-finalizadas.ts`)

O script segue o padrão de `scripts/pcp-import-iapp-orders.ts`: gera SQL para aplicar com o Supabase CLI vinculado.
Ele não guarda nem pede credencial.

- `--check-sql`: imprime uma consulta só de leitura com a quantidade de OPs que seriam concluídas, por tipo e coluna.
- `--emit-sql <arquivo>`: grava uma transação. O arquivo é criado com permissão 0600 e não sobrescreve um existente.

A transação:

- **Escolhe as OPs elegíveis:** OP com `status` em `a_produzir` ou `produzindo`, com pelo menos uma OS e com todas as
  OS executadas. As linhas ficam travadas com `for update`.
- **Conclui essas OPs:** grava `status = 'concluido'`, `phase_id = null` e `updated_at = now()`.
- **Grava um evento `move` por OP:**
  - `from_column`: a coluna anterior (`phase_id` ou `a_produzir`);
  - `to_column`: `concluido`;
  - `user_id`: `script`;
  - `payload`: `{ "automatic": true, "reason": "correcao-chamado-8" }`.
- **Grava uma linha de auditoria para o lote:**
  - `operation`: `pcp.concludeFinishedOrders`;
  - `user_id`: `script`;
  - `source`: `web`, porque a tabela só aceita `web` ou `mcp`;
  - alvo: `pcp.orders`;
  - `target_id`: `correcao-chamado-8`.

Rodar de novo não conclui nada além do que já foi corrigido, porque as OPs concluídas deixam de ser elegíveis. O
schema vem de uma constante única (`brsteel_pcp`), como no script do iApp.

Aplicação em produção:

1. Rodar o `--check-sql` pelo CLI e mostrar a contagem ao usuário.
2. Gerar o arquivo com `--emit-sql`.
3. Com a autorização do usuário, aplicar com
   `supabase db query --linked --project-ref <projeto> --workdir <diretório isolado> -f <arquivo>`.
4. Conferir com o `--check-sql`, que deve dar zero.

## Testes

- **Unitário** (`tests/operations/pcp-kanban-rules.test.ts`): `finishCompletesOrder` é verdadeira para a última OS
  pendente e falsa quando ainda resta OS aberta ou em execução, inclusive em outra fase. O teste cobre parte de OP com
  uma OS só e roteiro com várias OS.
- **Integração** (`tests/postgres/pcp-engineering.integration.ts`):
  - no teste do Kanban, depois de finalizar a última OS, o card já está em `concluido`, sem chamar `move`;
  - os eventos terminam em `…, 'finish', 'move'`, e o último `move` tem `payload.automatic = true`;
  - o clique duplo em "Passar para Concluído" continua sem erro e sem evento novo;
  - finalizar uma OS que não é a última não conclui a OP.
- **Integração do script:** com dados sintéticos no PostgreSQL local, o teste cria:
  - uma OP em produção com todas as OS executadas;
  - uma OP com OS aberta;
  - uma OP já concluída.

  O teste executa o SQL de `--emit-sql` e confere:
  - só a primeira OP foi concluída;
  - há um evento `move` com `reason`;
  - há uma linha de auditoria;
  - a segunda execução não muda nada.
- **Tela:** a escolha do aviso é uma função pura testada, `finishToast(snapshot, cardId)`, em
  `src/app/producao/quadro/board-snapshot.ts`.

## Fora do escopo

- **OPs-mãe de corte:** continuam em "A produzir" mesmo depois que todas as partes concluírem. É o chamado nº 9.
- **Apontamentos de consumo e produção:** a conclusão automática não lança estoque. É o chamado nº 11.
- **Coluna de espera "Check Q/Q Corte":** é o chamado nº 10.

## Aceite

- Finalizar a última OS leva a OP para Concluído, inclusive quando quem finaliza não é o líder da fase.
- Finalizar uma OS que não é a última não muda a coluna da OP.
- Depois da correção, o `--check-sql` em produção dá zero, e as 60 partes saem da coluna Corte com o status
  `concluido` e o evento de correção. A coluna Concluído do quadro mostra só as 50 últimas.
- `npm run lint`, `npm run typecheck:ci`, `npm run test:vitest` e `npm run test:postgres` passam, sem aumento de
  baseline.
