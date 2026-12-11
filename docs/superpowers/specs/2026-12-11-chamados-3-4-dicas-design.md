# Chamados nº 3 e 4: dizer por que o quadro não mostra o botão — desenho

Data: 11/12/2026. Chamados nº 3 e nº 4 (erro), abertos em 07/12/2026. O contexto está no
[diagnóstico dos chamados de 07/12](../plans/2026-12-10-chamados-kanban-diagnostico.md), seção "Nº 3 e nº 4".

## O que os chamados dizem

> Nº 3: "botao para passar as ops para a operaçao corte nao aparece"
>
> Nº 4: "A função \"Operador\" não está movimentando os Cards a partir da coluna \"A produzir\""

A causa foi de cadastro: o usuário da fábrica ainda não estava vinculado a um funcionário. O quadro decide quem
move cada card pelo funcionário vinculado e pela liderança da equipe, e sem vínculo quem não é administrador não vê
botão. O vínculo foi gravado às 12:46 de 07/12, e o Operador passou a finalizar OS às 12:48.

O código piorou a situação de três modos:

- **O quadro esconde o botão sem dizer por quê.** `moveError` (`src/lib/pcp/kanban-rules.ts`) devolve uma frase, mas
  o quadro (`postgres-pcp-kanban.ts`, montagem de `allowed`) só usa o resultado para decidir se há `moveTo`. A frase
  "Seu usuário não está vinculado a um funcionário" existe desde 13/11, mas fica no meio do subtítulo cinza da tela.
- **A tela de usuários confunde.** Entre 12:13 e 12:41, o administrador salvou a matriz "Permissões por Função" dez
  vezes. A matriz controla quais páginas cada papel abre, e não os botões do quadro.
- **A tela inicial do Operador é proibida para ele.** `homePath` (`src/lib/permissions.ts`) manda todo papel que não
  é Produção para `/vendas?tab=dashboard`, e o Operador não abre `/vendas`. É o 403 que aparece nos rastros do nº 3.

## Decisões

1. **O Operador vai para o Kanban de OPs depois do login**, como a Produção.
2. **O motivo vem do servidor.** A regra continua só em `kanban-rules.ts`. O quadro passa a devolver a frase que hoje
   descarta, e a tela só a mostra.
3. **Passar a conta da fábrica para o papel Produção fica fora deste trabalho.** É uma escolha de cadastro do
   administrador e não precisa de código.

## Comportamento

### Tela inicial

`homePath(role, permissions, inactivePages)` escolhe a primeira tela depois do login:

- a tela preferida do papel: `/producao/quadro` para Produção e Operador, `/vendas?tab=dashboard` para os demais;
- se o papel não abre a preferida (sem permissão ou página desativada), a primeira página que ele abre na ordem de
  `pagePermissions`, sem contar `/perfil`;
- se nenhuma abrir, `/perfil`.

"Abre" segue a mesma regra do menu (`dashboard-layout.tsx`): a página não está em `inactivePages`, e o papel está
na lista da página ou é Administrador. A permissão é conferida pelo caminho sem a query (`/vendas`, e não
`/vendas?tab=dashboard`).

O login (`src/app/login/page.tsx`) passa a usar as permissões que a resposta do login já traz: `login()` em
`AuthContext.tsx` devolve também `permissions` e `inactivePages`. O perfil (`PerfilPageClient.tsx`) continua mandando
só a Produção para a tela inicial depois de trocar a senha, agora pela mesma função.

### Motivo no card

- `KanbanTeam` ganha `name`. `loadPeople` lê o nome junto das equipes abertas.
- A frase de liderança de `moveError` e de `repeatedMoveError` passa a citar as equipes que cuidam da operação de
  referência e têm líder:
  - uma equipe: "Só o líder da equipe Corte passa este card.";
  - mais de uma: "Só o líder das equipes Corte ou Dobra passa este card.", com os nomes em ordem alfabética;
  - nenhuma equipe aberta com líder na operação: "Nenhuma equipe com líder cuida desta fase. O administrador cadastra
    a equipe em Engenharia > Equipes."
- `BoardCard.allowed` ganha `moveBlocked: string | null`. Quando o card tem próxima coluna (`nextColumn` não é nulo)
  e `moveError` recusa, `moveBlocked` traz a frase. Em todos os outros casos é `null`. Isso inclui a OP-mãe de
  corte, que recebe a frase que `moveError` já devolve para ela.
- No card, quando não há `moveTo` e há `moveBlocked`, a frase aparece numa linha discreta (texto pequeno e cinza, com
  um ícone de cadeado) no lugar do botão de passar.

### Aviso de falta de vínculo

Quando o usuário não é Administrador e `board.actorWorker` é nulo, o quadro mostra um aviso no topo, acima das
colunas:

> Seu usuário não está vinculado a um funcionário, por isso o quadro não mostra botões para você. O administrador
> faz o vínculo em Engenharia > Funcionários.

A frase sobre vínculo sai do subtítulo. Com vínculo, o subtítulo continua com "Você age como …". O administrador sem
vínculo não vê aviso, porque age como gestão.

### Tela de usuários

Em `src/app/configuracoes/page.tsx`:

- **Coluna "Funcionário" na tabela de usuários**, entre "Função" e "Ativo":
  - mostra o nome do funcionário vinculado (`workers.userId` igual ao id do usuário);
  - abaixo, "Líder de: Corte, Dobra", com as equipes abertas em que ele é o líder, em ordem alfabética;
  - funcionário inativo aparece com "(inativo)" e sem equipes, porque o quadro não usa funcionário inativo;
  - sem vínculo, mostra "—".
  - Os dados vêm de `getEngineering()` (`src/services/engineering-service.ts`), lida uma vez ao abrir a página. Se a
    leitura falhar, a coluna mostra "—" e o resto da página funciona.
- **Nota na matriz "Permissões por Função"**, no fim da descrição: "Os botões do Kanban de OPs não vêm daqui: quem
  move, inicia e finaliza é decidido pelo vínculo com o funcionário e pela liderança das equipes, em Engenharia."

## Fora do escopo

- Mudar o papel da conta da fábrica para Produção.
- Motivo para os outros botões do card (iniciar, finalizar, pausar). Os chamados falam do botão de passar.
- O link "Voltar ao painel" da página 404, que continua indo para `/vendas`.
- Encerrar os chamados nº 3 e 4 em /reportes. O administrador faz isso depois de conferir com o Operador.

## Testes

- `homePath`: a preferida de cada papel; Operador sem permissão no quadro cai na primeira página que abre; página
  preferida desativada; papel sem nenhuma página cai em `/perfil`.
- Regras do quadro: a frase cita uma equipe, duas equipes em ordem alfabética, e nenhuma equipe com líder; a mesma
  frase em `repeatedMoveError`.
- PostgreSQL (`tests/postgres/pcp-engineering.integration.ts`): o quadro de um líder de outra fase traz `moveTo` nulo
  e `moveBlocked` com o nome da equipe; o do líder certo traz `moveTo` e `moveBlocked` nulo.
- Os testes que conferem a frase antiga ("Só o líder da equipe desta fase pode passar o card adiante.") passam a
  conferir a nova.
