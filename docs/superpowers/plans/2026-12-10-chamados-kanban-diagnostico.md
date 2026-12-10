# Diagnóstico dos chamados do Kanban de OPs (07/12/2026)

Data: 10/12/2026. Fonte: `brsteel_support.tickets` no projeto Supabase de produção, lida só com `select`. A análise
cruzou cada chamado com as ações gravadas na sessão (breadcrumbs), os eventos do quadro
(`brsteel_pcp.production_order_events`), a auditoria de escrita (`brsteel_write.audit`) e o código atual.

Há 11 chamados. Os nº 1 e 2 já estão resolvidos. Os 9 abertos (nº 3 a 11) foram registrados em 07/12/2026, no
primeiro dia de uso do Kanban pela fábrica, e todos são da tela `/producao/quadro`.

## Retrato do quadro em 10/12/2026

- **60 partes de OP** na coluna Corte com a OS "Cortar" já executada, esperando "Passar para Concluído".
- **16 OPs-mãe de corte** em "A produzir", cada uma com 1 a 7 partes no Corte.
- **Nenhuma OP chegou a Concluído** até hoje.
- O líder do Corte finalizou 61 OS em 07/12 e não passou nenhum card adiante.

## Diagnóstico por chamado

### Nº 3 e nº 4 (erro): o Operador não move os cards de "A produzir"

**Causa (confirmada):** o usuário do Operador não estava vinculado a um funcionário (`workers.user_id`). O quadro decide
quem move cada card pelo funcionário vinculado e pela liderança da equipe (`moveError` em
`src/lib/pcp/kanban-rules.ts`). Sem o vínculo, quem não é administrador não vê nenhum botão.

**Evidência:**

- O chamado nº 3 é das 12:33 e o nº 4 é das 12:42.
- O vínculo foi gravado às 12:46:50 (`pcp.updateWorker`, mesmo horário do `updated_at` do funcionário).
- A partir das 12:48, o Operador finalizou OS normalmente.

**Por que confundiu:** entre 12:13 e 12:41, o administrador salvou permissões de papel em "Usuários e Permissões"
dez vezes. Essas permissões não mudam o quadro: o que vale é o vínculo e a liderança, cadastrados na Engenharia.

**Achado lateral:** o usuário da fábrica tem o papel Operador, e não Produção. Por isso:

- o primeiro acesso cai em `/vendas`, que o Operador não pode ler, e devolve 403 (está nos breadcrumbs do nº 3);
- ele não usa o fluxo do terminal compartilhado: login por crachá e saída após 30 minutos sem uso.

**Proposta:**

- Encerrar os dois chamados como resolvidos por cadastro, depois de confirmar com o Operador.
- Mostrar no quadro por que um card não tem botão. Por exemplo: "Só o líder da equipe Corte passa este card".
- Mostrar o vínculo e as equipes lideradas na tela de usuários.
- Decidir se o usuário da fábrica passa para o papel Produção, ou se `homePath` também leva o Operador ao quadro.

### Nº 5 (erro) e nº 8 (melhoria): sem "Passar para Concluído" depois do Corte

**Causa (provável, por inferência):** em 07/12, o Operador ainda não era líder da equipe Corte. A regra só deixa o
líder da fase passar o card adiante. Ele podia finalizar as OS porque elas foram iniciadas com o crachá dele, mas não
podia mover os cards.

**Evidência:**

- Às 12:50, já com o vínculo feito, o botão não apareceu.
- As equipes foram alteradas seis vezes em 08/12, das 16:44 às 16:48 (`pcp.updateTeam`).
- Hoje o Operador é líder do Corte, e a regra mostraria o botão para ele.
- Não há histórico das equipes para provar a liderança em 07/12.

**O nº 8 resolve a raiz:** a parte de OP tem uma única OS ("Cortar"). Quando a última OS do roteiro termina, não
sobra conferência a fazer. Proposta:

- Ao finalizar a última OS, concluir a OP na mesma transação, com o evento `move` marcado como automático.
- Corrigir uma vez as 60 partes que já estão nessa situação. É gravação em produção e precisa de autorização.

### Nº 6 (erro): demora para passar o card e tentativas repetidas

**Causa (hipótese forte, falta medir o tempo no servidor):** o atraso soma três partes.

1. **Região:** a função roda em `iad1` (Washington; o cabeçalho `x-vercel-id` responde `gru1::iad1`), e o banco
   fica em `sa-east-1` (São Paulo). Cada consulta atravessa o continente.
2. **Viagens ao banco em sequência:** "Passar e iniciar" faz cerca de 16 consultas, uma depois da outra. Recarregar o
   quadro faz cerca de 17. A sessão e as configurações de acesso também são lidas em toda requisição.
3. **Cliente desatualizado:** depois do sucesso, o card continua com o botão antigo até o quadro recarregar. O
   segundo clique no mesmo card devolve 400.

**Evidência:**

- De 12:58 a 13:02, houve mais de 30 sequências "Passar para Corte" → "Passar e iniciar", com 10 respostas 400.
- O mesmo padrão aparece nas sessões dos nº 7, 8 e 10.
- Os logs da Vercel de 07/12 já expiraram (o plano Pro guarda 1 dia).

**Proposta, em ordem:**

1. Medir o tempo do POST e do GET (`Server-Timing` ou log de duração).
2. Fazer a gravação devolver o quadro já atualizado, para o card não mostrar o botão antigo. O plano está em
   [2026-12-10-chamado-6-latencia-kanban.md](2026-12-10-chamado-6-latencia-kanban.md).
3. Tornar o "mover" idempotente: repetir um movimento que já aconteceu devolve sucesso, e não 400.
4. Reduzir as viagens ao banco: `loadPeople` passa de 5 consultas para 1, e `loadOrder` de 2 para 1.
5. Avaliar `regions: ["gru1"]`. Antes, conferir a região do Firestore, que ainda atende a sessão.

### Nº 7 (melhoria): passar partes de OP para o Corte em grupo, com um crachá

As partes de vários produtos são cortadas ao mesmo tempo. Proposta:

- caixa de seleção nos cards de "A produzir" que vão para a mesma coluna com crachá;
- barra "Passar N para Corte";
- um único crachá;
- ação `moveMany` numa transação só.

Isso também reduz as viagens ao banco do nº 6.

**Decidir:** tudo ou nada, ou sucesso parcial com a lista das OPs recusadas.

### Nº 9 (melhoria): encerrar card a qualquer momento (OPs-mãe de corte paradas)

**Causa (confirmada):** a OP de corte (o pulmão de peças cortadas) nasce com o roteiro inteiro da ficha
("Check Q/Q Corte > Dobrar > …"). Na prática, só as partes passam pelo Corte, e a mãe nunca anda.

Ela também não pode ser excluída:

- `closeError` só aceita OP em "A produzir" sem OS iniciada;
- `close` recusa quando alguma parte já começou.

No chamado, o administrador clicou em "Excluir OP" e cancelou.

**Proposta:**

- Concluir a OP-mãe de corte automaticamente quando todas as partes estiverem concluídas.
- Dar ao administrador um "Encerrar" que funcione em qualquer coluna, com motivo e evento gravado.

**Decidir:**

- O que acontece com as partes ao encerrar a mãe.
- Se a OP de corte deve nascer sem as OS do roteiro.

### Nº 10 (melhoria): "Check Q/Q Corte" como coluna de espera

**Hoje:** ao entrar em Check Q/Q Corte, o card pede para escolher um funcionário, clicar em "Iniciar" e depois em
"Finalizar", antes de passar adiante.

**Pedido:** a contagem começa quando o card entra na coluna e para quando o líder passa o card para a próxima fase.
Proposta:

- marca de "coluna de espera" na fase;
- ao entrar, a OS começa sem funcionário;
- ao mover para a próxima fase, a OS termina na mesma transação.

**Decidir:** vale só para Check Q/Q Corte ou para todas as colunas Check Q/Q.

### Nº 11 (erro): faltam os apontamentos de consumo e de produção

**Causa (confirmada):** isto ainda não foi construído. O item 4.1-c do
[plano de substituição do iApp](2026-11-12-copia-logica-iapp.md) registra que nenhum código do BR Steel grava estoque.
Finalizar uma OS só registra tempo e perdas.

**A base existe:**

- Os componentes da ficha já estão ligados às operações que o administrador citou:

  | Operação | Componentes | Fichas |
  | --- | --- | --- |
  | Check Q/Q Corte | 436 | 124 |
  | Cortar | 231 | 230 |
  | Embalar | 65 | 36 |

- Há 3 componentes em Dobrar e 1 em Check Q/Q Limpeza que fogem da regra e precisam de revisão.

**Regra informada no chamado:**

- consomem material: Corte, Check Q/Q Corte e Embalar;
- apontam produção: Corte e Check Q/Q Limpeza.

**Decidir antes do plano:**

- **Destino:** depósito do Bling ou livro interno primeiro.
- **Depósito:** qual recebe os lançamentos.
- **Quantidade:** atual da OP (depois das perdas) ou prevista.
- **Momento do lançamento.**
- **Estorno.**
- **Garantia contra lançamento duplicado.**
- **Risco de contagem dupla:** o iApp continuou recebendo as OPs em 07/12 (`pcp.exportIapp`, três vezes). Se ele
  ainda lança estoque no Bling, o BR Steel não pode lançar ao mesmo tempo.

## Ordem proposta

| Ordem | Chamados | Tipo | Depende de |
| --- | --- | --- | --- |
| 0 | 3, 4, 5 | Ação operacional sem código: confirmar que o líder do Corte vê os botões e passar as 60 partes | — |
| 1 | 6 | Ações escondidas após o sucesso, mover idempotente, medição, menos consultas e região | — |
| 2 | 8 (fecha o 5) | Concluir a OP ao finalizar a última OS, e corrigir as 60 partes | — |
| 3 | 9 | Concluir a mãe de corte com as partes e encerrar a qualquer momento | 2 |
| 4 | 10 | Coluna de espera | — |
| 5 | 7 | Seleção em grupo com um crachá | 1 |
| 6 | 11 | Apontamentos de consumo e produção | 2, 4, decisões acima |
| 7 | 3, 4 | Explicar a falta de botão, mostrar o vínculo na tela de usuários e definir a tela inicial | — |

Cada item vira um plano próprio (`superpowers:writing-plans`), com teste que falha antes da correção. A ordem
segue o que mais trava a fábrica hoje.
