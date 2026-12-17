# Produtos, estoque de acabados e picking

## Consultar e cadastrar

Em **Produtos**, filtre a grade por SKU, GTIN, nome, associação ou situação. O CSV segue a seleção. Abra a linha para conferir os dados técnicos, saldos, vendas faturadas no período e OPs abertas, conforme as permissões. O saldo virtual total pode incluir outros depósitos. Produtos e Saldos atualizam a consulta a cada cinco minutos enquanto visíveis. A leitura geral usa a mesma combinação de cache e observações de webhook do Estoque. O depósito dos acabados tem leitura própria.

Em **Estoque → Produtos acabados → Cadastro**, confirme o SKU exato de um produto final ou kit. O cadastro é interno. O administrador classifica o item e define uma única fonte e um depósito por SKU. Mantenha variações em códigos separados e use o grupo para exibi-las juntas. Para controle Bling, confira o ID e a conta da conexão atual. Um SKU ambíguo, inativo ou com estrutura incompatível exige revisão. Cadastre os componentes antes do kit virtual e revise a composição se ela mudar. O kit físico recebe um lote próprio. A capacidade dos kits virtuais usa os lotes disponíveis dos componentes, que podem estar em outros kits.

A tela requer acesso web a Estoque. Receber uma OP exige perfil de gestão ou operador com acesso à produção. O picking exige ainda acesso a Vendas. O administrador configura vínculos, abertura, entradas externas, confirmações, transferências, inventário, estorno e devolução. Somente o administrador vê custos. A rotina não cria produtos no ERP nem abre OPs.

## Consultar a grade de estoque

A aba **Estoque** abre em todos os depósitos. Ela reúne o controle local e o espelho do Bling por SKU, inclusive quando ainda não há lote. O controle local soma apenas lotes ativos. Para o controle Bling, a quantidade física vem do depósito configurado. Nos itens sem cadastro operacional, a grade usa o total do catálogo ou a leitura do depósito selecionado, quando disponível. Um valor ausente permanece sem informação. O saldo virtual aparece separadamente.

Para os itens sem cadastro operacional, a consulta busca os depósitos em grupos de até 50 produtos e reaproveita a leitura da mesma conta e catálogo por até cinco minutos. Se a leitura falhar, a grade avisa que o filtro pode omitir itens. O saldo geral continua disponível em **Todos os depósitos** quando informado.

Um lote do Bling detalha o saldo. A grade mostra a diferença entre o físico e os lotes ativos, sem somá-los. A impressão por lote exige lote disponível. Quando todos os lotes cobrem o saldo e têm custo, a grade usa seus custos. Para saldos do Bling sem lote, o custo do cadastro é uma referência identificada na tela.

Os filtros de origem, depósito, classificação e busca atuam sobre a grade e os indicadores. **Produto automático** inclui os itens elegíveis do Bling, mesmo fora da linha oficial de fabricação. **Produto marcado manualmente** mostra as escolhas explícitas em Produtos. **Acabado cadastrado** lista os produtos com controle operacional configurado. Insumos, pais de variações e kits virtuais cadastrados ficam fora dos totais de acabados. A capacidade dos kits permanece na seção de saldos por produto.

## Semiacabados

Em **Produtos**, selecione um item simples ativo com SKU único, clique em **Classificar** e escolha **Semiacabado**. A aba **Estoque → Semiacabados** mostra o saldo inclusive sem lote. A peça fica fora dos totais de acabados, de Insumos e do picking de vendas, inclusive como destino de uma associação ou componente de kit.

Na Engenharia, a peça pode ter ficha própria e ser material de outra ficha. A estrutura de componentes continua gerando as OPs de corte. Para reservar e consumir a peça, adicione-a em **Materiais da ficha**. Se já estiver na estrutura, a quantidade total por base deve coincidir. A classificação preserva as fichas e OPs existentes.

Quando a OP de corte gera partes, a OP-mãe apenas agrupa essas partes e conclui automaticamente ao terminar a última. A previsão, a reserva e os custos do corte consideram as partes. A OP semanal reserva e consome os materiais da montagem. Uma OP de corte sem partes continua exigindo os materiais da própria ficha. Ordens antigas com reservas ou consumo registrado mantêm a conferência desses materiais.

Para usar lotes, configure a origem e o depósito no cadastro do item antes de concluir a OP. Uma OP de corte vinculada à montagem pode gerar um lote com a quantidade líquida, com impressão em Etiquetas. A baixa por OP consome os lotes ativos mais antigos primeiro, em unidades inteiras. Com controle Bling, a reserva respeita o saldo do depósito e os lotes disponíveis. O consumo permanece pendente de conciliação com o espelho. A baixa da OP não envia movimentações ao Bling.

## Separar produtos e insumos

Todo item ativo elegível do Bling é produto por padrão. Um cadastro local de insumo com o mesmo SKU ou uma marcação de insumo no BR Steel o separa dos acabados. A consulta não grava eventos, lotes ou vínculos para picking. Um código ausente, ambíguo ou com identidade divergente exige revisão. Uma falha na leitura dos cadastros suspende a classificação automática.

Para corrigir um item, o administrador com acesso a Produtos e Estoque seleciona as linhas em **Produtos → Classificar**. **Produto**, **Semiacabado** e **Insumo** gravam uma escolha manual no BR Steel, com histórico. **Usar regra automática** remove a marcação, inclusive as tags importadas daquele item. A regra volta a considerar o cadastro local de insumos e a situação do item no catálogo. A correção não move saldos nem edita o Bling. O sistema protege os produtos operacionais já cadastrados e impede remover um insumo com reservas ou consumo pendente em OP.

Em **Comparar com insumos**, confira as sugestões por código único do cadastro local. Para aproveitar a tag do Bling, filtre os itens no ERP e cole a coluna de SKUs, um por linha. A lista substitui as sugestões e inclui itens ativos em modo automático. Confira os nomes, marque até 500 por vez e confirme. A classificação usa conta, ID do Bling e SKU. A classificação automática não impede importar novas tags depois.

Em **Estoque → Visão geral**, filtre os saldos do Bling por classificação, disponibilidade e depósito quando disponível.

### Estoque de insumos

Em **Insumos → Estoque de Insumo**, o administrador pode usar **Incluir do Bling** para marcar um item ativo em modo automático. A lista mostra os insumos classificados no BR Steel. Itens novos aparecem com o saldo do Bling. Se o SKU já tiver uma ficha local, a origem anterior permanece até a confirmação em **Controle**.

Para classificar em lote, filtre os produtos ativos pela tag **INSUMO** ou **Insumos a laser** no Bling e exporte os dados para planilha no formato padrão. Em **Insumos → Estoque de Insumo → Importar tags**, abra o CSV, XLS ou XLSX (primeira aba, até 15 MB e 20 mil registros). Confira a seleção e confirme até 500 por vez. Reabra o mesmo arquivo para continuar. A prévia separa novas inclusões, atualizações de tags, itens que já têm as tags do arquivo e pendências.

Na grade, **Todas as tags** inclui os itens sem tag. Selecione **INSUMO**, **Insumos a laser** ou **Sem tag** para filtrar a lista e os indicadores. A tag é independente da origem do saldo. Um SKU com as duas tags aparece em ambos os filtros e só uma vez na visão geral. A importação soma as tags reconhecidas às já salvas. A ausência de uma tag no arquivo não apaga marcações anteriores.

A leitura acontece no navegador. A seleção usa o nome exato da tag em **Grupo de Tags/Tags**, inclusive quando o valor vem como `Grupo:INSUMO` ou `Laser:Insumos a laser` entre outras tags separadas por `|`. A prévia compara **Código** e **ID** quando presente, ignora as colunas de saldos e não altera classificações anteriores. Revise itens ambíguos, IDs divergentes e códigos ausentes. Um SKU com dois cadastros vigentes permanece bloqueado. Excluídos históricos não substituem os ativos.

Os pais de variações aparecem separados dos indicadores. Só as variações classificadas individualmente entram na grade. Para trazer novas tags, repita a importação. Para desfazer uma marcação, use **Produtos → Classificar → Usar regra automática**.

- **Bling** mostra físico e virtual, com a data da leitura. Em **Controle**, escolha todos os depósitos ou fixe um deles. O filtro da grade é temporário. Indicadores usam o físico da seleção e respeitam os filtros. Um saldo ausente é exibido como indisponível.
- **Local** usa somente entradas e saídas do BR Steel. Informe a unidade ao criar uma ficha. O saldo começa em zero ou retoma o saldo anterior da ficha. A troca de origem preserva o histórico e nunca soma saldos.
- Somente administradores trocam a origem. Operadores com permissão podem movimentar fichas locais. A movimentação de fichas espelhadas é bloqueada também no servidor. Falhas de leitura ou divergências de conta, ID ou SKU exigem revisão, sem troca automática de origem.

A tela consulta o espelho ao abrir, ao retornar à aba, a cada cinco minutos com a aba visível e pelo botão **Atualizar**. A prévia isolada utiliza a cópia local do catálogo. Nenhuma dessas ações envia estoque ao Bling.

## Vincular insumos a uma ficha técnica

Em **Produção → Engenharia → Fichas técnicas**, abra uma ficha ou clique em **Nova ficha**. Busque o produto acabado pelo nome ou SKU, confira o código da ficha, defina a quantidade base e inclua pelo menos uma operação. Para testar uma receita, escolha o status **Amostra**.

Em **Adicionar insumo**, busque por nome ou SKU e filtre por tag. Informe o consumo para a quantidade base e escolha **Geral** ou uma operação do roteiro. Se o cadastro não tiver unidade, preencha esse campo na ficha. Para uma base de 10 peças e consumo de 2 kg, a ficha exibe 0,2 kg por peça. Alterar a base recalcula esse indicador e mantém as quantidades digitadas.

Somente administradores editam fichas. Um insumo pode aparecer em etapas distintas. O sistema bloqueia repetições na mesma etapa e o uso do mesmo SKU em insumos e componentes. Os componentes continuam na estrutura de corte. Salvar insumos registra apenas o consumo previsto, sem gerar ordens, reservar, baixar estoque ou enviar alterações ao Bling.

## Conferir insumos nas ordens de produção

Em **Produção → Ordens de produção**, a prévia acompanha a quantidade e as linhas selecionadas na fila, na OP avulsa e no pedido de venda. Cada linha consome a quantidade da ficha multiplicada pela quantidade a produzir e dividida pela base da ficha. Na fila e na avulsa de corte entram também as partes que geram OPs filhas. No pedido entram apenas as partes selecionadas.

- **OPs → Insumos** considera a ordem e suas filhas. **Lotes gerados → Insumos** reúne as ordens daquele lote. Ambas as consultas comparam a quantidade original planejada com o estoque atual, inclusive ao consultar uma ordem concluída.
- A aba **Insumos** reúne todas as ordens com status **A produzir** e **Produzindo**, incluindo cada parte uma única vez. A coluna **Necessário** preserva o previsto da ficha. **Livre** desconta as reservas e as baixas do espelho ainda a conferir. **Falta** considera o consumo já registrado e soma de volta as reservas das ordens consultadas para evitar descontá-las duas vezes. Uma ordem com consumo finalizado não pede mais insumos.
- O saldo segue a origem e o depósito configurados em Insumos. Vínculos divergentes, unidades incompatíveis e saldos desconhecidos exigem conferência. Uma ficha sem insumos deixa o cálculo parcial. Use **Atualizar** para reler os saldos.
- Novos lotes preservam a receita de cada ficha ao gerar as ordens. Para ordens anteriores sem essa cópia, a tela avisa quando usa a ficha atual. A consulta exige acesso à produção e aos insumos. A falta não bloqueia a geração e a consulta não reserva nem movimenta estoque.

## Reservar e registrar consumo real

Aplique a migration operacional `20261216120000_pcp_materials.sql` no banco do ambiente antes de habilitar o fluxo. Os controles exigem permissão de escrita em Produção e Insumos. OPs antigas sem receita preservada e fichas sem insumos continuam com o fluxo anterior.

1. Em **OPs** ou no **Quadro**, abra **Insumos** e escolha **Liberar OP e reservar**. Cada OP, inclusive cada parte, tem sua própria liberação. Se faltar saldo livre ou algum vínculo estiver inconsistente, nenhum insumo da ordem será reservado. A liberação mantém a OP em **A produzir** até o início pelo quadro.
2. A reserva protege o saldo de outras OPs e saídas manuais. Antes de iniciar a produção ou registrar consumo, é possível **Desfazer reserva**. Para mudar origem, depósito ou vínculo, resolva antes as reservas e pendências.
3. Em **Registrar consumo**, informe somente a quantidade utilizada nesta vez. É possível registrar várias parcelas. Quantidades acima da reserva exigem justificativa e saldo livre adicional. O histórico guarda cada lançamento. Se uma baixa local for interrompida, atualize a tela e use **Retomar baixa** para reaproveitar a mesma referência.
4. **Finalizar consumo** libera a sobra e encerra os lançamentos. Justifique qualquer insumo sem uso. O quadro exige a confirmação para concluir a OP, inclusive a mãe de corte quando termina a última parte. Encerrar uma OP com motivo libera a reserva restante e preserva o consumo realizado.

No controle **Local**, cada consumo gera uma saída vinculada à OP. No controle **Bling**, o consumo reduz apenas a disponibilidade calculada no BR Steel e fica **a conferir**. O saldo físico espelhado permanece intacto. Quando o lançamento externo já estiver refletido no espelho, um administrador pode usar **Conferir espelho** com a referência da baixa para retirar o desconto interno daquele insumo na OP. A conferência é manual e não envia nada ao Bling.

## Entrada automática ao concluir a OP

A última OS ou a passagem para **Concluído**, individual ou em grupo, registra o lote na mesma transação da conclusão. Vale para a OP semanal principal de um SKU cadastrado como acabado ou kit físico. O sistema desconta todas as perdas, inclusive da última OS, e os recebimentos anteriores válidos. Uma OP sem saldo líquido, uma parte, uma OP de corte e um kit virtual não geram lote. Encerrar uma OP com motivo também não gera entrada.

A quantidade líquida deve ser inteira. Uma transferência em andamento ou um vínculo de conta incompatível impede concluir a entrada e a OP. Corrija o cadastro ou a transferência e tente novamente. A conclusão usa os preços preservados nas baixas da OP, sem buscar preços atuais no ERP.

Em **Produção → Quadro**, os cartões concluídos mostram os lotes e o atalho **Imprimir etiquetas** para quem tem acesso de gestão ou operação do estoque. O atalho já seleciona o lote. A impressão também fica disponível em **Estoque → Lotes**. O lote local fica disponível para picking. O lote Bling pode ser etiquetado enquanto aguarda conferência, mas continua fora do saldo disponível. A conclusão da OP e a impressão não enviam entradas ao Bling.

OPs anteriores à implantação e SKUs ainda sem cadastro de acabado continuam disponíveis para recebimento manual. O quadro indica a entrada pendente. Confirme o cadastro e confira o que já foi recebido antes de lançar a diferença. Não há recebimento retroativo em massa.

## Custo de produção por lote

Cada baixa preserva a quantidade e o preço de custo vigente do insumo na origem escolhida. Para controle local, vale o preço do cadastro local. Para controle Bling, vale o custo do insumo identificado no espelho. A reserva e a sobra liberada não entram no cálculo. Uma baixa retomada conserva o preço da solicitação original.

Em **Produção → OPs → Insumos**, o administrador acompanha o custo parcial. Se uma baixa não tiver preço positivo, use **Informar custo** antes de concluir a OP e indique a referência. O valor vale só para as baixas anteriores daquele SKU ainda sem custo na OP. O cadastro, o Bling e os lotes anteriores ficam intactos. Sem consumo ou com preço faltando, o lote automático fica sem custo calculado. As baixas sem preço aparecem no detalhe e o recebimento não fica bloqueado.

A migration [20261216140000_pcp_hourly_costs.sql](../supabase/operational/migrations/20261216140000_pcp_hourly_costs.sql) acrescenta as tarifas por operação e a memória de cálculo da OS ao banco operacional. Aplique-a antes de usar esta versão. Lotes anteriores mantêm o custo registrado.

Em **Produção → Engenharia → Operações → Editar**, o administrador informa mão de obra, energia e despesas indiretas em reais por hora da operação, com até quatro casas decimais. Energia é uma tarifa horária definida pela fábrica. Use zero para uma parcela que não se aplica. Se deixar os três campos vazios, as OS iniciadas sem tarifa deixarão o custo da OP pendente. Alterações valem para as próximas OS iniciadas, inclusive em ordens já abertas.

Cada OS guarda suas tarifas ao iniciar e a duração ao finalizar. Contam as horas de execução de cada operação, descontadas as pausas e excluídas as etapas de espera. Com expediente cadastrado, contam só as interseções com os períodos de trabalho, exceto feriados, no horário de São Paulo. Sem expediente, vale o tempo corrido menos pausas. A prévia inclui apenas operações concluídas. As ordens históricas sem registros de tempo para custeio continuam com a regra de insumos.

O sistema soma os valores de todas as OS por categoria antes de arredondar cada parcela para centavos. Soma essas parcelas ao consumo real e divide o total pelas peças aproveitadas, descontando as perdas de todas as etapas uma única vez. Com perda total, a OP guarda o valor e não gera lote. Diferenças de arredondamento são distribuídas entre entradas e saídas parciais.

Exemplo com três peças previstas e uma perda. Com R$ 25,41 consumidos e meia hora produtiva a R$ 36/h de mão de obra, R$ 9/h de energia e R$ 15/h de despesas indiretas, o custo fica em R$ 55,41 para duas peças, ou R$ 27,705 por unidade.

Em **Estoque → Lotes**, abra o código para conferir as baixas, o total da OP, a quantidade líquida e o valor do lote. O custo da OP também segue para as entradas manuais da mesma ordem e tem prioridade sobre o custo digitado. O histórico de picking preserva o valor alocado na saída. A referência comercial por SKU na Central de promoções permanece independente.

## Comparar a ficha com a execução

Em **Produção → Engenharia → Fichas técnicas**, o administrador informa o preço previsto por unidade de cada insumo, os minutos por operação para a quantidade base e o percentual de perda esperado. **Usar custo** copia a referência disponível do cadastro local ou do espelho para a ficha. Ajustar essa referência na ficha não muda o preço do insumo. O resumo mostra a estimativa para a quantidade base e o custo por peça aproveitada.

Na geração, a OP preserva a ficha, os preços, as tarifas horárias e o roteiro produtivo em seu lote de ordens. O consumo e o tempo previstos são proporcionais à quantidade bruta da OP. A perda esperada pode ser fracionária e reduz o rendimento esperado. O custo real usa o preço registrado nas baixas e as tarifas fixadas ao iniciar cada OS. A espera fica fora dos dois cálculos.

Em **Produção → OPs → Insumos**, consulte **Previsto × real**. Durante a execução o administrador vê os apontamentos parciais. Ao concluir, a diferença é o realizado menos o previsto. Sinais positivos indicam aumento. A comparação inclui custo total e por peça, parcelas de custo, tempo por operação, perdas e consumo por SKU e unidade, agrupando insumos repetidos no roteiro. A mesma comparação da OP inteira aparece no detalhe do lote gerado, mesmo quando a entrada é parcial.

Exemplo para uma ficha de dez peças com perda de 20% e dez minutos produtivos. Uma OP de cinco peças prevê cinco minutos e quatro peças aproveitadas. Se perder duas, o custo real será dividido por três. Na perda total não há custo unitário. Sem preço ou tempo previsto, o campo correspondente fica indisponível. Ordens antigas que preservaram só a receita comparam as quantidades, sem usar os preços atuais da ficha. Lotes anteriores mantêm o registro original.

## Painel de custos de produção

Em **Produção → OPs → Custos**, o administrador consulta as OPs concluídas no quadro. O painel começa no mês corrente até hoje. A data usada é a última movimentação para Concluído em horário de São Paulo, com os dois dias do filtro incluídos. Ordens sem esse registro, em andamento ou encerradas por motivo ficam de fora. Cada OP entra uma vez, inclusive se foi recebida em partes ou se teve perda total. OPs de corte e de componentes aparecem com seus próprios lançamentos.

Filtre pelo nome, SKU ou número exato da OP. Os cartões e as diferenças financeiras usam somente ordens com custo previsto e real completos. A contagem mostra quantas podem ser comparadas. **OP** mostra também os valores individuais disponíveis das demais. Selecione **Produto**, **Dia** ou **Mês** e clique em uma linha para abrir a lista de ordens. Clique em uma OP ou em um destaque para ver o cálculo e os lotes vinculados.

Quando uma OP consome um semiacabado produzido por outra OP comparável dos filtros atuais, o consolidado conta essa parcela apenas na OP consumidora. A baixa identifica o lote de origem. O previsto é rateado pela fração consumida da produção boa da OP de origem. O real usa os centavos registrados na baixa de cada lote. A parcela ainda em estoque continua na origem. A regra vale para os cartões, os gráficos e as linhas por produto, dia e mês, mesmo quando a produção e o consumo ocorreram em meses diferentes.

A visão **OP** e os detalhes de cada ordem preservam os custos integrais. Se o filtro deixar apenas uma das duas ordens, ela também entra integralmente no consolidado. Sem vínculo de baixa com o lote, a coincidência de SKUs não gera desconto.

**Evolução mensal** compara o previsto e o real por mês de conclusão, do mais antigo ao mais recente. Selecione um SKU no gráfico para acompanhar somente aquele produto. **Custo por produto** mantém a comparação de todos os produtos dos filtros do painel em ordem decrescente de custo real. Os percentuais mostram o desvio em relação ao previsto. Só aparecem meses e produtos com pelo menos uma OP comparável. Para abrir o painel com filtros iniciais, use os parâmetros `from` e `to` no formato `AAAA-MM-DD` e `produto` com o nome ou SKU.

Os destaques usam os pares disponíveis para cada indicador. O painel ordena aumentos e reduções pelo tamanho da diferença. O consumo compara a variação percentual de cada insumo dentro da OP, agrupado por SKU e unidade, com previsão positiva. O tempo compara a duração produtiva e as perdas comparam unidades. Empates priorizam a OP de maior número. Marque **Somente acima do previsto** para restringir os três destaques a aumentos. Essa opção mantém os totais, os gráficos e a tabela do período. Os indicadores usam apenas os dados preservados no BR Steel.

## Conferir entrada e imprimir

1. Na implantação, fixe uma data de corte por depósito, confira pedidos em trânsito e conte as unidades físicas. Em **Receber → Abertura de saldo**, registre só a parte sem lote. O sistema compara o físico informado com o depósito Bling quando aplicável. Não há envio na abertura.
2. Para uma OP semanal principal concluída ainda com saldo a receber, escolha uma parcela até o saldo líquido de perdas e recebimentos anteriores. Use referência única por SKU e parcela. Para acabados externos, informe o documento. Um serial exige uma única unidade.
3. Um lote local entra ativo. No modo Bling, o lote nasce pendente. Em **Lotes**, confira o lançamento pelo documento, código do lote, conta, depósito e quantidade antes de informar o comprovante. A conciliação verifica o saldo físico. O saldo sozinho não comprova qual lançamento ocorreu.
4. Em **Etiquetas**, selecione o lote, as cópias e o formato térmico de 80 × 50 mm ou A4. Imprima a 100% ou salve como PDF. O CODE128 identifica o lote. Cópias repetem o código. Para rastrear uma única peça, use um lote de uma unidade com serial. O histórico registra a solicitação de impressão mesmo quando o diálogo é cancelado.

## Vendas e Pedidos

Em **Vendas → Pedidos**, escolha um período de até 93 dias. Abra um pedido para ver as linhas vendidas e o produto físico de cada uma. A situação comercial permanece na fonte de Vendas. Separação, documento, conferência e liberação são registros internos. O campo de previsão do pedido não define o prazo de postagem.

- Um administrador com acesso a Vendas, Produtos e Estoque pode vincular uma linha ao SKU pai ou montar um kit com quantidades por unidade vendida. Confirme medida, cor e variação. Sugestões do cadastro comercial precisam de confirmação. O alcance inicial é só a linha. O vínculo por loja vale para o mesmo SKU vendido e identificação de produto em pedidos abertos e futuros.
- A etiqueta de separação de 100 × 150 mm e a ficha A4 usam o código interno BRP seguido do ID do pedido. A geração do documento não comprova impressão física. Para imprimir etiquetas de produtos, abra **Etiquetas dos lotes**. Para bipar um kit, confira cada componente físico.
- A demanda do PCP soma as peças pendentes do recorte por SKU físico. Pedidos em revisão ficam de fora. A consulta não reserva estoque. Para SKUs com ficha e roteiro ativos, **Gerar OP** permite confirmar a falta depois de descontar lotes ativos e quantidades em OPs semanais abertas. O servidor verifica novamente a demanda e o saldo antes de criar uma OP avulsa. A análise de vendas faturadas e os custos comerciais continuam independentes.

### Fluxo, pacotes e documentos

- Em **Produtos → SKU pai e kits**, filtre as linhas em aberto por período, loja, SKU vendido, SKU físico ou pedido. A confirmação afeta a separação. A edição dos vínculos comerciais continua disponível em **Pendências e vínculos**. Não associe manualmente duas medidas ou variações diferentes.
- Em **Pedidos → Fluxo**, o administrador pode exigir início da separação, definir até oito etapas ordenadas antes da conferência, reter situações do Bling e exigir o documento de separação. Ao editar o fluxo, as etapas personalizadas anteriores deixam de valer. A liberação interna continua exigindo conferência. Alterações locais sinalizam a fila nas abas abertas e nos clientes conectados à mesma instância. Há atualização periódica de dois minutos e ao retomar a aba.
- Para separar um pacote, use o identificador original quando disponível ou selecione pedidos pendentes da mesma loja e use **Agrupar envio**. A conferência grava cada pedido isoladamente. Se houver interrupção, leia novamente o código para retomar os pendentes. A busca direta aceita BRP e #ID. A busca adicional procura referências de loja, pacotes, rastreio, ID de envio, QR com campo id e chave de NF nos últimos 93 dias. Um código ambíguo é bloqueado.
- Em **Documentos**, escolha um pedido ou selecione vários. A opção local combina PDFs em memória, sem enviá-los ao servidor. Os arquivos precisam de conferência manual. A consulta de DANFE usa o PDF disponível no espelho do pedido. O servidor só baixa documentos fiscais HTTPS do domínio do Bling.
- O Mercado Livre exige uma relação entre ID de loja e conta em `BRSTEEL_ML_STORES`, em JSON, e uma sessão válida da conta. A etiqueta exige número da venda, vendedor e envio compatíveis. O Melhor Envio usa `BRSTEEL_MELHOR_ENVIO_TOKEN` e `BRSTEEL_MELHOR_ENVIO_AGENT` no servidor para localizar etiquetas geradas por identificador ou rastreio e solicitar [impressão privada](https://docs.melhorenvio.com.br/reference/impressao-de-etiquetas). Não há compra, pagamento ou emissão fiscal.
- Com emulador ativo, a rota de documentos bloqueia consultas externas. Os pedidos sintéticos marcados para simulação permitem gerar PDFs sem valor fiscal ou de transporte. Não guarde tokens, snapshots comerciais ou PDFs reais no repositório.

## Conferir saída e corrigir

- Consulte o número do pedido ou use `#` seguido do ID. Leia SKU ou GTIN para alocação FIFO. Leia lote ou serial para identificar uma origem exata. Informe o volume e a quantidade. A conferência completa registra os lotes usados. Volte a Pedidos para liberar a expedição internamente. A venda no Bling continua responsável pela baixa oficial. O picking nunca envia uma saída ao ERP.
- Para estoque Bling, o físico deve coincidir com os lotes ativos antes ou depois da baixa deste pedido. Outras diferenças exigem conciliação. A falha de conexão mantém a fonte configurada. Para o modo local, confirme antes do piloto como evitar baixa comercial duplicada no ERP.
- Em **Histórico**, pesquise pedido, SKU, OP, lote, serial ou operador. Estorne uma conferência indevida integralmente uma vez. Registre uma devolução física com quantidade, lote e comprovante. Cancelar a venda no ERP é uma ação separada.
- Em **Transferência**, reserve o saldo integral. O picking e os ajustes ficam suspensos. Movimente fisicamente e concilie o ERP antes de confirmar o destino. Cancele a reserva apenas com a origem recomposta. Para inventário, informe a contagem do lote e uma referência única. Se houver unidades acima da entrada original, identifique a origem de um novo lote.
- Em **Custos**, compare o custo comercial elegível do próprio SKU com o custo informado ou a referência Bling registrada na entrada. A média pondera as quantidades originais com custo conhecido. O picking registra o custo dos lotes consumidos e exclui conferências estornadas do acumulado. O total é anterior a devoluções. Lotes de produção identificam o consumo da OP. Valores desconhecidos aparecem como traço.

## Ambiente e liberação

Antes de publicar, siga o [roteiro de liberação](liberacao-acabados-pcp.md). A versão exige as três migrações de acabados, insumos da OP e custos por hora antes da atualização do aplicativo. A falta de colunas do PCP também afeta fluxos existentes, inclusive o quadro.

Use o [guia local](desenvolvimento-local.md) e a [cadeia PostgreSQL operacional](../supabase/operational/README.md). A [migration de acabados](../supabase/operational/migrations/20261215160000_finished_goods.sql) cria três tabelas com RLS. O backup atual inclui as três e a restauração reconhece também os dois manifestos anteriores. Sem a migration, a consulta sinaliza indisponibilidade e bloqueia movimentações. Os pedidos continuam usando o seletor de fonte da aplicação.

Antes de cadastrar itens Bling, defina o identificador estável `BRSTEEL_BLING_ACCOUNT_ID` da única conta conectada. A identificação é de configuração e precisa ser conferida com a credencial ligada ao sistema. Não alterne contas com lotes em aberto. Sem configuração, a leitura usa o identificador interno `principal`.

O envio de entrada fica desligado por padrão e indisponível no emulador. Qualquer ativação exige escopo próprio, conta validada, depósito, procedimento de baixa e autorização. Apenas com o identificador explícito e `BRSTEEL_FINISHED_ENTRY=enabled` o administrador pode digitar a confirmação do lote para uma tentativa real de entrada. Uma falha de comunicação mantém o lote pendente e não autoriza repetição. Verifique no Bling antes de conciliar ou anular. A confirmação manual de uma entrada existente dispensa o envio.

Para validar com dados sintéticos, siga o [guia de qualidade](qualidade.md). As suítes `npm run test:vitest` e `npm run test:postgres` cobrem o Bling simulado e a concorrência no banco descartável. Uma OP de 100 com três perdas permite parcelas de 60 e 37. Separar 65 consome 60 e cinco. O estorno recupera 97. Antes de um piloto, valide a etiqueta no equipamento da fábrica, a configuração de baixa e os pedidos em trânsito com os responsáveis.
