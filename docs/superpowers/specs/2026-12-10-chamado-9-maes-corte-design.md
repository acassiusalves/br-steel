# Chamado nº 9: OP-mãe de corte conclui com as partes, e encerrar OP a qualquer momento — desenho

Data: 10/12/2026. Chamado nº 9 (melhoria). O contexto está no
[diagnóstico dos chamados de 07/12](../plans/2026-12-10-chamados-kanban-diagnostico.md), seção "Nº 9".

## Problema

A OP de corte é o pulmão de peças cortadas. Ela nasce como mãe, com o roteiro inteiro da ficha
("Check Q/Q Corte > Dobrar > …"), e as peças nascem como partes, com a OS "Cortar". Na fábrica, só as partes passam
pelo Corte, e a mãe nunca anda.

Em 10/12/2026, depois da correção do chamado nº 8, havia 16 OPs-mãe de corte em "A produzir". Destas, 15 tinham todas
as partes concluídas e uma tinha 3 partes ainda abertas.

Essas mães atrapalham de três formas:

- **Ninguém consegue excluí-las.** O "Excluir OP" só aceita OP em "A produzir" sem OS iniciada, e recusa quando alguma
  parte já começou.
- **Contam como "Em OP" no gerador.** A consulta `openOrders` de `src/server/persistence/postgres-pcp-orders.ts`
  soma as mães em `a_produzir`, `produzindo` e `suspenso`. A fila do corte desconta essa quantidade e sugere cortar
  menos.
- **Podem ser movidas por engano.** O líder da fase de destino consegue passar a mãe para "Check Q/Q Corte", o que
  começaria o roteiro dela.

## Decisões

1. **A OP-mãe de corte conclui sozinha.** Quando não sobra nenhuma parte aberta e ao menos uma foi concluída, ela vai
   para Concluído. Vale só para mãe do tipo `corte` com partes. A OP semanal de pedido com partes de corte segue o
   roteiro dela, como hoje.
2. **"Excluir OP" vira "Encerrar OP".** Só o administrador encerra. Funciona em qualquer coluna do quadro, mesmo com OS
   iniciada, e o motivo é obrigatório.
3. **As partes ainda abertas saem junto.** Ao encerrar uma mãe, as partes abertas são encerradas com o mesmo motivo. As
   partes já concluídas não mudam.
4. **As 15 mães paradas saem por correção.** O script do chamado nº 8 ganha um segundo critério e é aplicado uma vez,
   com autorização.

## Comportamento

### Termos

- **Parte aberta:** parte com `status` em `a_produzir`, `produzindo` ou `suspenso`.
- **Mãe de corte:** OP com `kind = 'corte'`, sem `parent_order_id` e com pelo menos uma parte.
- **No quadro:** OP com `status` em `a_produzir` ou `produzindo`.

### Regras puras (`src/lib/pcp/kanban-rules.ts`)

`KanbanOrder` ganha dois campos opcionais:

- `kind?: 'semanal' | 'corte'`;
- `parts?: { total: number; open: number; concluded: number }`, preenchido para toda OP. Em OP sem partes,
  `total` é 0.

Funções novas:

- **`isCorteMother(order)`:** devolve `kind === 'corte' && (parts?.total ?? 0) > 0`.
- **`corteMotherCompletes(parts)`:** devolve `parts.total > 0 && parts.open === 0 && parts.concluded > 0`.

Funções que mudam:

- **`moveError`:** recusa a mãe de corte antes das outras checagens, com a mensagem "A OP-mãe de corte vai sozinha
  para Concluído quando as partes terminam."
- **`closeError`:**
  - Se não é administrador: "Só o administrador encerra OP."
  - Se a OP não está no quadro: "Só dá para encerrar OP que está no quadro."
  - Fora isso, não há restrição de coluna nem de OS iniciada.

### Repositório (`src/server/persistence/postgres-pcp-kanban.ts`)

- **`loadOrder`:** passa a ler, na mesma consulta, `kind`, `parent_order_id` e as contagens de partes (total, abertas
  e concluídas). Devolve `parentId`.
- **Conclusão da mãe:** um helper interno, `concludeCorteMother(client, parentId, actor, workerId)`, trava a mãe
  com `for update` e relê as contagens de partes. Se a mãe ainda está no quadro, é de corte e
  `corteMotherCompletes` vale, ele grava na mesma transação:
  - na mãe: `status = 'concluido'`, `phase_id = null` e `updated_at = now()`;
  - um evento `move` com:
    - `from`: a coluna da mãe;
    - `to`: `concluido`;
    - `payload`: `{ "automatic": true, "reason": "partes-concluidas" }`;
    - `worker_id`: o funcionário da parte, quando houver;
    - `user_id`: o usuário da sessão;
  - a auditoria `pcp.moveOrder`.
- **Quando o helper roda:** em toda saída de uma parte do quadro, na mesma transação:
  - em `finish`, quando a parte conclui sozinha (chamado nº 8);
  - em `move`, quando a parte vai para `concluido`;
  - em `close`, quando a OP encerrada é uma parte.
- **`close(orderId, actor, reason)`:** recebe o motivo.
  - Na OP: grava `status = 'encerrado'` e `updated_at = now()`, e um evento `close` com `from` igual à coluna atual e
    `payload` `{ "reason": <motivo> }`.
  - Nas partes abertas, se a OP for mãe: grava `encerrado` com o evento `close` e `payload`
    `{ "reason": <motivo>, "parentOrderId": <id da mãe> }`.
  - Nas partes concluídas ou já encerradas: não mexe.
  - Grava a auditoria `pcp.closeOrder` para cada OP encerrada.
  - Não mexe nas OS. Uma OS em execução numa OP encerrada fica como está, e a OP sai do quadro.
- **`board`:**
  - A consulta das OPs passa a trazer as contagens de partes.
  - `BoardCard` ganha `parts: { total; open; concluded } | null`, que vale `null` quando a OP não tem partes.
  - `allowed.moveTo` fica `null` para mãe de corte, porque `moveError` a recusa.
  - `allowed.close` vale para o administrador em qualquer card no quadro.

### Operação, serviço e tela

- **Operação.** `close` passa a validar `{ orderId: uuid, reason: string }`. O motivo tem `trim`, no mínimo 3 e no
  máximo 300 caracteres.
- **Serviço.** `closeOrder(orderId, reason)`.
- **Tela.**
  - O botão "Excluir OP" vira "Encerrar OP", com o mesmo ícone e a mesma cor.
  - A janela de confirmação tem o título "Encerrar a OP X?" e o texto: "A OP sai do quadro e não conta mais em nenhum
    relatório nem no 'Em OP' do gerador. As partes ainda abertas saem junto; as já concluídas ficam como estão. Fica
    registrada como encerrada, com o motivo."
  - A janela tem o campo "Motivo (obrigatório)". "Encerrar OP" só habilita com 3 caracteres ou mais.
  - O aviso de sucesso diz "OP encerrada."
  - O card da mãe de corte mostra "Partes: X de Y concluídas".

### Script de correção (`scripts/pcp-concluir-ops-finalizadas.ts`)

O script ganha um segundo critério: mãe de corte no quadro, sem parte aberta e com pelo menos uma parte concluída. As
OPs que entram por ele recebem o motivo `correcao-chamado-9`. As do critério do nº 8 continuam com
`correcao-chamado-8`.

- **`--check-sql`:** passa a agrupar também pelo motivo.
- **Evento.** O `payload` passa a ser `{ "automatic": true, "reason": <motivo da linha> }`.
- **Auditoria.** Grava uma linha por motivo presente no lote: `target_id` é o motivo, e a linha só existe quando
  alguma OP foi concluída por aquele motivo.
- **Primeira execução.** Os dois critérios leem o estado de antes da execução. Se o critério do nº 8 concluir a última
  parte de uma mãe, a mãe só entra na execução seguinte. Hoje o critério do nº 8 dá zero em produção.

Aplicação em produção:

1. Rodar o `--check-sql`. A contagem esperada é de 15 mães com o motivo `correcao-chamado-9`.
2. Com autorização do usuário, aplicar o `--emit-sql`.
3. Rodar o `--check-sql` de novo e conferir que voltou vazio.

### Efeito no gerador

As mães concluídas deixam de contar no "Em OP". A fila do corte volta a sugerir esses SKUs quando o estoque pedir.
Isso é intencional: hoje esses SKUs estão travados pelas mães paradas.

## Testes

### Unitários (`tests/operations/pcp-kanban-rules.test.ts`)

- `isCorteMother` é verdadeira para mãe de corte com partes. É falsa para OP de corte sem partes e para OP semanal
  com partes.
- `corteMotherCompletes` só é verdadeira com zero partes abertas e ao menos uma concluída. É falsa quando todas as
  partes foram encerradas.
- `moveError` recusa a mãe de corte, mesmo para o administrador.
- `closeError` aceita o administrador em qualquer coluna, inclusive com OS em execução. Recusa quem não é
  administrador e recusa OP fora do quadro.

### Integração (`tests/postgres/pcp-engineering.integration.ts`)

Os dados são sintéticos, gravados por SQL, e quem age é o administrador.

- Uma mãe de corte com duas partes. Ao finalizar a OS da primeira parte, a mãe continua em "A produzir" com
  `parts = { total: 2, open: 1, concluded: 1 }`. Ao finalizar a segunda, a mãe fica `concluido`, com o evento
  `move` de `reason` `partes-concluidas`.
- Encerrar uma mãe com uma parte aberta e uma concluída:
  - a mãe e a parte aberta ficam `encerrado`, com o motivo nos eventos e `parentOrderId` na parte;
  - a parte concluída não muda.
- Encerrar a última parte aberta de uma mãe que tem outra parte concluída conclui a mãe.
- `close` sem motivo é recusado pela operação, com motivo de menos de 3 caracteres.
- O quadro mostra `parts` no card da mãe e `allowed.moveTo = null`.
- Script: uma mãe com partes todas concluídas entra pelo motivo `correcao-chamado-9`. Uma mãe com parte aberta não
  entra. A segunda execução não grava nada.

### Operações e tela

- **Operações** (`tests/operations/production-kanban-operations.test.ts`): a linha de `close` passa a levar
  `reason`. Um caso novo recusa `close` sem motivo.

## Fora do escopo

- **OP semanal de pedido com partes:** a mãe segue o roteiro dela.
- **Finalizar repetido na última OS:** ainda responde "Esta OS não está em execução.". Fica como acompanhamento.
- **Apontamentos de estoque:** chamado nº 11.

## Aceite

- Ao concluir a última parte aberta de uma mãe de corte, a mãe vai para Concluído na mesma gravação e sai do "Em OP".
- A mãe de corte não pode ser passada para a próxima coluna por ninguém.
- O administrador encerra qualquer OP do quadro, com motivo, e as partes abertas saem junto.
- Depois da correção, o `--check-sql` em produção volta vazio, e as 15 mães ficam `concluido`, com o evento de
  correção.
- `npm run lint`, `npm run typecheck:ci`, `npm run test:vitest` e `npm run test:postgres` passam, sem aumento de
  baseline.
