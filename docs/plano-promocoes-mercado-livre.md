# Promoções do Mercado Livre no BR Steel

Plano de 14/12/2026 para o site brasileiro. A [referência da API](mercado-livre-promocoes-api.md) descreve as famílias de campanha, seus contratos e as fontes oficiais. Este plano define o recorte operacional, como conferir os resultados e o que fica para outras etapas.

## Objetivo e decisões

Em **Marketplace → Promoções ML**, o vendedor escolhe a conta, compara oportunidades e acompanha participações por anúncio. O administrador pode preparar e confirmar uma alteração por vez quando a escrita estiver habilitada. A página e o MCP usam o mesmo motor. Cada oferta conserva a conta, a campanha, o tipo, o anúncio e o identificador da oferta quando houver. Um anúncio pode aparecer em várias campanhas e ter mais de uma oferta na mesma campanha.

A leitura das contas conectadas confirmou campanhas tradicionais, relâmpago, SMART, SMART_LIGHTNING e liquidação Full. O catálogo de campanhas pode omitir nomes e datas. O total informado pelo provedor pode contar anúncios enquanto a lista contém mais ofertas. A busca de vários anúncios de uma vez pode ser negada mesmo quando a consulta individual funciona. Esses casos orientam a paginação, a identificação dos registros e os avisos de dados incompletos.

### Etapa 1. Descoberta e comparação

- Consultar as contas já conectadas. Validar o vendedor pelo token e o site MLB sem substituir uma conta indisponível pela principal.
- Ler campanhas por conta e itens por campanha em páginas. Preservar o cursor opaco e informar páginas pendentes, falhas e possibilidade de retomar. O sistema consulta os anúncios ativos e em seguida os pausados das campanhas retornadas ao vendedor. Descontos isolados podem exigir consulta por anúncio.
- Exibir preço de referência, preço da oferta ou sugestão, estoque, limites, percentuais de participação e prazos. Separar os estados da campanha e da oferta. Buscar por anúncio, SKU ou título e aplicar os filtros aos resultados visíveis.
- Comparar pelo [critério compartilhado](../src/lib/ml-promotions.ts). A pontuação ordena uma revisão comercial e não prevê faturamento. Oferta com prazo encerrado, ação indisponível, saldo desconhecido ou insuficiente, desconto inválido ou sem preço comparável recebe zero. Entre as candidatas, são 20 pontos por preço e estoque compatíveis, até 40 pela menor parcela de desconto do vendedor, até 30 pelo aporte do ML e 10 se faltarem até 72 horas para o primeiro prazo relevante. O cálculo desconta um ponto por ponto percentual do vendedor, usando o desconto total se faltar o percentual. Soma três pontos por ponto percentual do ML, limitado a 30. Arredonda cada parcela.
- A página estima o repasse de **uma unidade** usando a [tarifa de venda](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/comissao-por-vender) e a [cotação de envio do vendedor](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/custos-de-envio) para o preço promocional. A tarifa já inclui a parcela fixa e o frete já considera o desconto de envio. O repasse é o preço menos esses dois valores. A contribuição é o repasse menos o custo interno. A margem de contribuição estimada é a contribuição dividida pelo **preço promocional**, em porcentagem. O cálculo é anterior aos impostos e à conciliação da venda.
- A consulta web recebe até cinco pares de anúncio e preço por lote. O servidor verifica o vendedor e usa os dados do anúncio da conta para cotar. Uma cotação só é reutilizada na mesma conta, anúncio e preço, até atualizar a lista. Os tipos elegíveis são DEAL, LIGHTNING, DOD, SELLER_CAMPAIGN e PRICE_DISCOUNT. Sem uma cotação completa em reais, com aporte positivo do Mercado Livre ou desconto extra ao comprador, o repasse e a margem ficam indisponíveis. Se faltar apenas o custo do produto, a página ainda mostra o repasse. A adesão direta exige contribuição positiva.
- O MCP mantém o contrato de custo total por unidade informado em `unitCost`, com todas as despesas da oferta. Nesse canal, as tarifas e o frete já incluídos no custo manual não são deduzidos novamente.

### Uso da Central de promoções

1. Escolha a conta do Mercado Livre. Em **Visão geral**, o resumo acompanha os filtros ativos. Os atalhos de **Revisar anúncios** contam anúncios distintos nas páginas da conta já consultadas. Selecionar um atalho ou uma campanha no calendário substitui os filtros anteriores. O calendário usa o horário de Brasília e mostra vigências completas ou o prazo de adesão quando informado isoladamente.
2. Em **Campanhas**, escolha uma campanha para ver seus anúncios. As campanhas de cupons recebidas do Mercado Livre aparecem nessa mesma lista. Para isolá-las, escolha **Cupom do vendedor** no filtro de tipo de promoção. A criação de cupons e a configuração de orçamento continuam no Mercado Livre.
3. Busque por título, SKU ou número de anúncio. A barra reúne a busca, os filtros rápidos de aporte e prioridade e o total de anúncios. Em **Filtrar e ordenar**, selecione campanha, tipo, status e ordem de revisão. Cada anúncio mostra a primeira oferta na ordem escolhida. **Ver mais ofertas** expande as demais na mesma linha. **Comparar propostas** mantém os anúncios com pelo menos duas ofertas visíveis.
4. Na lista da web, administradores recebem o custo do produto consultado no Bling para um único cadastro ativo com o SKU exato. Para kits, usa-se o custo do próprio kit, sem somar os componentes. Um custo ausente ou inválido mantém **Informar custo** disponível. A leitura é feita em lotes, sem gravar no cadastro. O indicador **Com custo** conta anúncios com custo do Bling ou informado manualmente. Em **Completar custo**, inclua apenas as despesas internas adicionais por unidade. Sem custo no Bling, informe o produto e as demais despesas internas. Exclua a tarifa e o frete já descontados pelo Mercado Livre. O custo informado vale para as propostas daquele anúncio até trocar de conta, recarregar ou sair. A ordenação por margem consulta as ofertas filtradas e deixa as margens desconhecidas no fim. A simulação individual não altera a comparação.
5. Confira na própria linha o preço sugerido, o desconto e o resultado por unidade. Para aderir nesse preço, use **Confirmar adesão**. A ação direta exige permissão de escrita, custo conhecido, saldo positivo, oferta elegível e condições completas. Se a campanha exigir uma reserva de estoque ou aplicar desconto adicional ao comprador, abra **Ver detalhes**. Nas campanhas com preço editável, alterar o desconto recalcula o preço e vice-versa. Confira o resultado e confirme na janela.
6. A lista identifica cada anúncio pausado junto ao título. Pendências de consulta aparecem agrupadas por mensagem e indicam as campanhas afetadas. A aplicação apresenta os dados enviados pelo provedor, como miniatura, modalidade, frete grátis, estoque e percentuais. A parcela informada na oferta tem precedência sobre a da campanha, inclusive se for zero. Os indicadores de oportunidades descrevem as ofertas carregadas. Apuração de visitas, conversão e valor líquido recebido depende de outras fontes.

### Oportunidades por SKU, estoque e produção

Em **Oportunidades**, selecione uma loja ou **Todas as contas**. A página intercala as campanhas das lojas e informa quando a leitura ainda está incompleta. O comparativo considera anúncios ativos. Se uma campanha falhar, a outra é consultada separadamente. Selecione a conta para simular uma oferta. Essa aba só gera prévias de simulação, inclusive para administradores.

O [cálculo compartilhado](../src/lib/promotion-supply.ts) agrupa anúncios pelo SKU exato. O saldo é único entre campanhas e contas. Não some limites de ofertas para estimar o estoque que pode ser comprometido. Full tem saldo próprio. Variações divergentes, logística desconhecida, cadastros duplicados ou saldo incerto ficam fora das recomendações.

- **Saldo atual** vem do saldo virtual do depósito Estoque. A [consulta de abastecimento](../src/server/persistence/promotion-supply.ts) verifica o código no Bling e usa o mínimo de produtos simples ativos sem estrutura. Fichas com mais de 24 horas ou ausentes exigem nova consulta. A conferência de códigos pode ser reutilizada por dez minutos e o saldo por um minuto. Ao atingir o limite por consulta, os códigos restantes aguardam conferência.
- **Cobertura** usa a demanda fiscal do PCP nos últimos 84 dias completos em São Paulo. Divide-se o saldo pela venda média diária. O histórico precisa cobrir a janela inteira, com listagem de hoje há no máximo uma hora. Notas com itens incompletos suspendem o cálculo até a próxima sincronização. Uma nova conferência pendente de itens já copiados gera um aviso. Itens acima do limite fiscal do PCP impedem a recomendação daquele SKU.
- **Reserva** usa o maior valor entre o mínimo do Bling e a demanda de 30 dias, arredondado para cima. Para **Promover agora**, a cobertura precisa superar 45 dias e o excedente precisa atender aos limites de uma oferta elegível. Os dois prazos são ajustáveis. Sem vendas, saldo acima do mínimo entra em **Estoque parado**. O risco de ruptura considera o saldo da visualização, mesmo com reposição a caminho.
- **Simular entrada da produção** acrescenta somente ordens semanais principais da fila em produção, descontadas as perdas. Exclui subordens, pedidos vinculados e reposição Full. A projeção considera entrada integral sem novas vendas. Recalcule após a entrada efetiva e confira custo, margem e vigência antes de aderir.

### Etapa 2. Gestão de participações por anúncio

| Campanha | Operações desta entrega, conforme estado e condições atuais |
| --- | --- |
| DEAL | Aderir, editar preço compatível e retirar. Preservar as restrições da oferta em vigor. |
| LIGHTNING | Aderir com preço e quantidade. Retirar antes do início quando permitido. Exigir uma única oferta compatível e a mesma referência `ref_id` na campanha e no anúncio. |
| SMART e PRICE_MATCHING | Aceitar a condição base e retirar a oferta identificada. |
| SMART_LIGHTNING | Aceitar a condição com quantidade dentro dos limites. Retirar apenas em `pending` e antes do início. |
| PRE_NEGOTIATED e UNHEALTHY_STOCK | Aceitar os termos acordados ou retirar. A retirada pode encerrar a candidatura. |
| Outras famílias | Consultar conforme disponibilidade da API. Identificar ações indisponíveis. |

1. Validar acesso atual antes de ler os dados e confirmar a identidade do vendedor. Na prévia, reler a campanha e a oferta exata, preço, limites, situação e estoque.
2. Mostrar dados da operação e riscos. Se a gestão estiver desabilitada ou o usuário só tiver leitura, não emitir autorização de escrita.
3. Na tabela, consultar o repasse para os anúncios exibidos. Só ao clicar em **Confirmar adesão**, solicitar a prévia assinada e comparar a conta, o anúncio, a campanha, a oferta e as condições com a linha escolhida. Se houver divergência ou aviso, abrir os detalhes para revisão sem enviar a adesão. Na janela de detalhes, validar automaticamente as condições quando já houver custo do Bling ou total informado e os campos obrigatórios estiverem completos. Sem custo, usar **Gerar prévia**. A edição dos campos invalida a prévia anterior. O envio sempre exige um clique explícito em **Confirmar adesão**, **Confirmar alteração** ou **Confirmar retirada**. A confirmação literal continua obrigatória no MCP. A prévia vale por quatro minutos. Vincular a autorização assinada ao usuário, canal, cliente MCP quando houver, conta, vendedor, alvo e termos. Na web, recalcular a cotação no preço escolhido e vincular tarifa e frete à prévia assinada. Revalidar na confirmação, inclusive se o repasse mudar ou ficar indisponível. Recusar prévia expirada ou alterada. Uma confirmação repetida da mesma prévia válida devolve o registro existente.
4. Reservar a operação em transação antes de chamar o provedor. Enviar uma única alteração. Registrar o resultado e consultar o estado posterior. Se houver incerteza, reconciliar antes de uma nova tentativa. Não remover ofertas em massa.

### Etapa 3. Página e MCP

A página usa `POST /api/operations/ml-promotions`, com sessão e origem do BR Steel. Esse POST também transporta consultas. O MCP usa o consentimento OAuth da conexão. As permissões da página valem nos dois canais. Novas capacidades não são concedidas retroativamente. A conexão deve autorizar a análise e, em separado, a gestão. A cópia congelada do piloto PostgreSQL não expõe operações externas.

Para atualizar uma conexão, refaça a autorização no cliente MCP e selecione **Analisar promoções do Mercado Livre**, **Consultar estoque** e **Consultar vendas**. Para projetar entradas, selecione também **Consultar produção**. O usuário precisa ter acesso às respectivas páginas, inclusive às ordens de produção para a projeção. A ausência desse último acesso mantém o comparativo de saldo atual e omite as ordens. Cada requisição MCP admite uma chamada de ferramenta para preservar a auditoria individual.

| Ferramenta MCP | Como usar |
| --- | --- |
| `listar_contas_promocoes_ml` | Escolher a conta pelo identificador e conferir `canWrite`. |
| `listar_campanhas_ml` | Passar `accountId`. Conferir campanha, situação, prazo e cobertura. |
| `analisar_oportunidades_ml` | Informar `accountId`, `type`, `promotionId` e, para continuar, `cursor`. Comparar as páginas e campanhas relevantes antes de resumir. |
| `comparar_oportunidades_ml` | Enviar uma ou duas campanhas em `campaigns`, cada uma com `accountId`, `type` e `promotionId`. Continuar cada `nextCursor` em `cursor` na campanha correspondente. Usar `reserveDays`, `excessDays` e `project` para simular critérios. Conferir `partial`, avisos, `belowReserve` e o SKU entre páginas. Apenas `kind=now` indica uma candidata atual para avaliar margem. |
| `simular_promocao_ml` | Usar também `itemId`, `offerId` se presente, `operation` (join, update, remove), preço e estoque quando exigidos. `unitCost` é opcional. Apresentar os termos ao usuário e aguardar a decisão. |
| `confirmar_promocao_ml` | Usar exclusivamente o token da prévia e a confirmação literal fornecida pelo usuário para aquela ação. Conferir o resultado. |
| `conferir_promocao_ml` | Informar a referência da operação para conferir o estado e atualizar o registro local sem reenviar a alteração ao vendedor. |

A frase e a autorização assinada são entregues ao mesmo cliente MCP. O servidor verifica os dados e as permissões, mas não consegue provar quem digitou a frase. Habilitar escrita apenas para clientes com aprovação humana de cada ação comercial.

Exemplo de pedido de análise

“Compare as campanhas desta conta para o mesmo anúncio. Mostre as três melhores oportunidades, minha parcela, o estoque e os prazos. Pare na simulação.” Uma leitura parcial deve identificar as campanhas e páginas ausentes.

### Etapa 4. Validação e publicação

- Exercitar as consultas, filtros, ausência de dados, preços, estoque, mudanças de conta e ofertas com o mesmo anúncio. Conferir prévia, revogação de acesso, alteração de condições, tentativas repetidas e estado incerto em ambiente isolado.
- Executar lint, TypeScript contra a baseline, Vitest com Firestore emulado e build. Revisar as permissões e a integração no PR contra main. Não incluir dados reais, respostas privadas ou credenciais.
- Publicar a leitura separadamente da ativação comercial. A escrita externa vem desligada. Na web exige `ML_PROMOTIONS_WRITES_ENABLED=true` e administrador com acesso à página. No MCP exige ainda `MCP_WRITES_ENABLED=true`, capacidades `promocoes:read` e `promocoes:write`, autorização do aplicativo no ML e conexão atualizada. A configuração global do MCP também afeta quais permissões de outros módulos podem ser oferecidas no consentimento.
- A [homologação](../scripts/lib/mcp-staging-config.ts) permanece em leitura. A [verificação de produção](../scripts/lib/mcp-production-config.ts) aceita o modo de gestão com os dois controles ativos, MCP e OAuth habilitados. Consulte o [procedimento de ativação e suspensão](mcp-producao.md#ativação-comercial). Os administradores podem autorizar a gestão em todas as contas. Cada operação é confirmada para um único anúncio e uma única conta.
- Para um piloto comercial, escolher a conta, o anúncio e a condição, autorizar explicitamente cada operação e conferir o estado na central do ML. Para suspender novas alterações, desativar a configuração de escrita de promoções e publicar a configuração. Isso preserva a consulta e não desfaz alterações já enviadas.

### Como conferir uma operação pendente

Guarde a referência exibida na prévia. Use o mesmo usuário e canal da operação. No MCP, use também o mesmo cliente e mantenha as permissões de gestão para consultar a referência. A página permite ao administrador consultar suas operações da web mesmo com o envio desativado.

O servidor grava a operação em `mlPromotionOperations` e reserva o alvo em `mlPromotionLocks` no Firestore. Uma consulta pode encerrar uma validação interrompida antes do envio após 90 segundos. Depois de iniciar um envio, a reserva continua até haver prova suficiente da alteração ou da rejeição. A consulta de referência nunca reenvia a alteração.

Uma resposta HTTP 408, uma retirada sem confirmação HTTP de sucesso ou uma adesão sem identificador ou reserva verificável podem exigir conferência assistida. Em SMART_LIGHTNING, o saldo restante não comprova a quantidade reservada. Se o resultado continuar pendente, compare vendedor, campanha, anúncio, oferta e condições no painel do Mercado Livre com o registro da operação. Encaminhe a referência ao responsável técnico para reconciliar as evidências antes de liberar o alvo. Não há desbloqueio automático por tempo após o envio.

### Verificação em ambiente isolado

1. Com Firestore emulado e provedor fictício, abra duas contas com campanhas distintas. Verifique a separação dos resultados, a busca por SKU, a comparação e o bloqueio por estoque zerado.
2. Em uma DEAL com faixa de R$ 100 a R$ 136, simule R$ 130 com tarifa de R$ 15, frete de R$ 5 e custo do produto de R$ 80. Confira repasse de R$ 110, contribuição de R$ 30 e margem de 23,08%. Confirme que um frete ausente deixa a margem em branco e um frete explicitamente zero é aceito. Verifique que R$ 140 é rejeitado e que o vendedor recebe a prévia sem autorização para confirmar.
3. Com um administrador de teste e provedor simulado, confira a adesão direta com custo e a prévia manual sem custo. Simule uma mudança no preço sugerido antes do clique e verifique que a janela de revisão abre sem envio. Em **Ver detalhes**, altere o desconto, confira o novo preço e a margem e volte ao percentual inicial para recuperar os centavos da sugestão. Alterar preço ou estoque invalida a autorização. No MCP, uma frase incorreta não deve enviar nada. Duas confirmações idênticas devem gerar uma única solicitação externa e a mesma referência.
4. Pelo SDK do MCP, consulte as contas, campanhas e oportunidades. Gere duas prévias de alteração para o mesmo anúncio. Confirme uma e verifique se a outra é rejeitada pela mudança de preço. Retire a participação e consulte o resultado pela referência. Use apenas o provedor fictício neste roteiro.

### Etapas seguintes

Priorizar conforme os resultados do piloto. Ampliar para criação e orçamento de campanhas próprias, desconto individual, cupons e volume. Incluir simulação SMART Flex, conciliação de notificações e reconciliação automática. Para ordenar por contribuição líquida, validar vínculo de SKU e variação, custo de produto, tarifa e frete no preço proposto, repasses, preço vencedor e volume vendido. Confirmar a contribuição realizada pelos pedidos. Essas ampliações dependem de dados e contratos próprios.
