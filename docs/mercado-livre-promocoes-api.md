# Promoções do Mercado Livre Brasil

Referência da API para o site `MLB`, consultada em 14/12/2026. A matriz descreve o que o Mercado Livre documenta. A disponibilidade de cada ação no BR Steel depende da implementação da [operação protegida](../src/server/operations/ml-promotions.ts), das permissões e da elegibilidade atual da conta. O [plano de implementação](plano-promocoes-mercado-livre.md) detalha as ações disponíveis e os resultados das consultas de leitura.

Para decidir sobre um anúncio, identifique a conta, a campanha e o candidato, compare a contribuição esperada com a venda atual, confirme as condições e confira o resultado no Mercado Livre. Uma campanha ativa pode conter candidatos que ainda não participam e uma oferta ativa pode perder para outro preço no checkout.

## Descoberta, identidade e leitura

Use a base `https://api.mercadolibre.com/seller-promotions`, o cabeçalho `Authorization: Bearer <access_token>` do vendedor e `app_version=v2` na query. Os caminhos abaixo omitem esse parâmetro por brevidade. O aplicativo precisa da [permissão funcional de promoções, cupons e descontos](https://developers.mercadolivre.com.br/pt_br/permissoes-funcionais) compatível com a operação. A autorização no BR Steel e o consentimento OAuth do MCP precisam ser verificados pelo servidor separadamente.

| GET relativo à base | O que conferir |
| --- | --- |
| `/users/{seller_id}` | Campanhas e convites do vendedor. Leia `results[]`, `id`, `type`, `name`, `status`, datas, `benefits` e `paging`. O exemplo usa `offset`, `limit` e `total`. Sinalize cobertura parcial se a lista recebida estiver incompleta. |
| `/promotions/{promotion_id}?promotion_type={tipo}` | Detalhes das famílias com campanha, incluindo regras, vigência e prazo de adesão. Para desconto individual, consulte o anúncio diretamente. |
| `/promotions/{promotion_id}/items?promotion_type={tipo}` | Participações e oportunidades da campanha. O `id` de cada linha identifica o anúncio. Confira os campos de oferta, preço, estoque e datas da linha. |
| `/items/{item_id}` | Promoções associadas ao anúncio, preços, status e referências. Complete os dados gerais com a campanha correspondente. |
| `/candidates/{candidate_id}` e `/offers/{offer_id}` | Recursos apontados pelas notificações. Relacione `item_id`, `promotion_id`, `type` e `status.id` ao vendedor autorizado. |

Nos [itens de uma campanha](https://developers.mercadolivre.com.br/pt_br/gerenciar-ofertas), `status=candidate|pending|started` filtra a participação. `status_item=active|paused` filtra o anúncio, com padrão `active`. Para incluir pausados, consulte-os separadamente. Use `item_id` para verificar um anúncio específico. Omitir esse filtro e examinar só a primeira página pode produzir uma ausência falsa.

O limite por página de itens é 50, também o padrão. Leia o cursor opaco na resposta e aceite as grafias `search_after` e `searchAfter`. Envie a última string como `search_after`, preservando conta, campanha e filtros. O cursor vale cinco minutos e avança em um sentido. Sem próximo cursor, terminou a paginação. Em caso de expiração, reinicie a consulta e deduplique as linhas. Identifique faltas, falhas e repetições de cursor antes de publicar totais.

Separe os identificadores da conta interna, do vendedor ML, da campanha e do anúncio. Preserve o tipo exato e os IDs como strings. Em SMART, o `offer_id` do candidato pode aparecer como `ref_id` na leitura por anúncio. Guarde o identificador devolvido após a adesão para ações na oferta criada. Nunca derive um ID do outro por troca de prefixos.

## Operações sobre um anúncio

Use `/items/{item_id}?app_version=v2`. Em **POST** (adesão) e **PUT** (alteração), envie `promotion_type` e os demais campos no corpo JSON. Em **DELETE** (saída), envie `promotion_type` e os identificadores indicados na query, sem corpo. As colunas abaixo mostram campos adicionais ao tipo. O traço indica que não há operação direta documentada.

| Tipo e referência oficial | POST | PUT | DELETE |
| --- | --- | --- | --- |
| [DEAL](https://developers.mercadolivre.com.br/pt_br/servicos-gerenciamento-de-contatos/campanhas-tradicionais) | `promotion_id`, `deal_price`, opcional `top_deal_price` | Mesmos campos | `promotion_id` |
| [MARKETPLACE_CAMPAIGN](https://developers.mercadolivre.com.br/pt_br/convivencia-me1-me2/campanha-com-co-participacao) | `promotion_id` | — | `promotion_id`, `offer_id` |
| [PRICE_DISCOUNT](https://developers.mercadolivre.com.br/pt_br/produto-consulta-de-usuarios/desconto-individua) | `deal_price`, `start_date`, `finish_date`, opcional `top_deal_price` | — | Só o tipo, todos os níveis de comprador |
| [DOD](https://developers.mercadolivre.com.br/pt_br/ofertas-do-dia) | `deal_price` | — | Só o tipo, antes do início |
| [LIGHTNING](https://developers.mercadolivre.com.br/pt_br/ofertas-relampago) | `deal_price`, `stock` | — | Só o tipo, antes do início |
| [VOLUME](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br/campanhas-de-desconto-por-quantidade) | `promotion_id` | — | `promotion_id`, `offer_id` |
| [PRE_NEGOTIATED e UNHEALTHY_STOCK](https://developers.mercadolivre.com.br/pt_br/desconto-pre-acordado-por-item) | `promotion_id`, `offer_id` acordado | — | `promotion_id`, `offer_id`. O anúncio perde a candidatura |
| [SELLER_CAMPAIGN](https://developers.mercadolivre.com.br/pt_br/campanhas-do-vendedor) | `promotion_id`, `deal_price`, opcional `top_deal_price` | Só `FLEXIBLE_PERCENTAGE`, conforme estado | `promotion_id` |
| [SMART](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas/campanhas-smart-price-matching) | `promotion_id`, `offer_id` candidato. Há variantes Flex abaixo | Só com Flex elegível | `promotion_id`, `offer_id` criado |
| [SMART_LIGHTNING](https://developers.mercadolivre.com.br/pt_br/tendencias/campanhas-smart-price-matching) | `promotion_id`, `offer_id` candidato, `stock` | — | `promotion_id`, `offer_id` criado, apenas `pending` |
| [PRICE_MATCHING](https://developers.mercadolivre.com.br/pt_br/recurso-visits/campanhas-price-matching) | `promotion_id`, `offer_id` candidato | — | `promotion_id`, `offer_id` criado |
| [PRICE_MATCHING_MELI_ALL](https://developers.mercadolivre.com.br/pt_br/gerenciamento-perguntas-respostas/campanhas-price-matching) | Automática, 100% ML, sem candidato | — | `promotion_id`, `offer_id` criado |
| [SELLER_COUPON_CAMPAIGN](https://developers.mercadolivre.com.br/pt_br/cupons-do-vendedor) | `promotion_id` | — | `promotion_id` |

### Condições que mudam a decisão

- **Preço definido pelo vendedor.** Em DEAL, PRICE_DISCOUNT e SELLER_CAMPAIGN, use `min_discounted_price` e `max_discounted_price` quando disponíveis. `suggested_discounted_price` pode ser nulo e os limites podem desaparecer após a adesão. `price: 0` de um candidato não é uma oferta gratuita. DEAL depende de convite e pode exigir aprovação. Um preço dentro da faixa ainda pode falhar na análise de credibilidade.
- **Desconto individual.** A vigência máxima é 14 dias, do começo do primeiro dia até o fim do último, independentemente das horas enviadas. O desconto geral deve ser de pelo menos 5% e inferior a 80%. O preço opcional dos níveis 3 a 6 deve ser menor. A documentação exige diferença mínima de 5 pontos percentuais para descontos até 35% e 10 pontos acima disso. Um DEAL pode adiar sua aplicação. Aumento de preço remove o desconto.
- **Campanha do vendedor.** No PUT do anúncio inclua `promotion_id`, o tipo e os campos alterados. Em `pending`, é possível subir ou baixar preços e adicionar ou remover o desconto de fidelidade com `top_deal_price` ou `remove_loyalty: true`. Em `started`, os preços só podem cair e a presença do desconto de fidelidade deve ser preservada.
- **Ofertas curtas.** O estoque mínimo de DOD é informativo. Em LIGHTNING e SMART_LIGHTNING, escolha unidades inteiras positivas dentro de `stock.min` e `stock.max`. O esgotamento encerra a oferta relâmpago. Para SMART_LIGHTNING, o ML atribui o horário e o valor. Leia `start_date`, `end_date` e `stock.remaining_stock`. Não envie datas, preço ou aportes nessa adesão.
- **Saída e nova entrada.** Para editar PRICE_DISCOUNT, DOD ou LIGHTNING, o ML orienta excluir e reaplicar, quando permitido. São atos independentes, com risco de perder a oportunidade. Aumentar o preço base pode retirar o anúncio de MARKETPLACE_CAMPAIGN ou VOLUME e impedir nova adesão. Em PRICE_MATCHING a lista de candidatos muda diariamente e a duração indicada é de até dez dias.

### SMART e recálculo Flex CoFund

Uma campanha SMART pode durar até 30 dias. A [documentação do Flex](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/campanhas-smart-price-matching) distingue três decisões. Verifique as sugestões e os limites retornados para o item. Quando `flex_available` é `false` ou faltam os dados necessários, mantenha a edição indisponível.

1. Para aceitar a oferta base, envie apenas os identificadores e o tipo da matriz.
2. Para aceitar a sugestão Flex sem edição, mapeie `suggestion_final_price`, `suggestion_seller_amount` e `suggestion_meli_amount` para `new_price`, `seller_amount` e `meli_amount` no POST. Omita os identificadores de recálculo.
3. Para propor outra contribuição ou preço final, use `POST /items/{item_id}/offer-suggestion?app_version=v2`. Envie no JSON `offer_id` e exatamente um de `seller_amount` ou `final_price`. Mostre o resultado ao vendedor. Na confirmação, copie sem alterações `new_price`, `seller_amount`, `meli_amount`, `flex_id` e `flex_edit_type` junto de `promotion_id`, `promotion_type` e `offer_id`. Use POST para o candidato e PUT para a oferta existente. Em `pending` a contribuição pode subir ou cair dentro da faixa. Em `started` o mínimo é o maior entre o aporte atual e `flex_min_seller_amount`.

O ML determina `meli_amount`. Se a proposta mudar, solicite novo cálculo e nova confirmação. Não reconstrua o valor com percentuais ou arredondamentos locais.

## Criar e administrar campanhas próprias

Use `POST /promotions` para criar e `PUT /promotions/{promotion_id}` para atualizar, sempre com `promotion_type` no JSON. Use `DELETE /promotions/{promotion_id}?promotion_type={tipo}` para excluir a campanha inteira. Inclua `app_version=v2` na query dos três métodos. A adesão de cada anúncio é uma operação separada.

Na criação, informe `name`, `start_date`, `finish_date`, `sub_type` e o tipo. Os exemplos de data local usam `AAAA-MM-DDTHH:mm:ss`. Em SELLER_CAMPAIGN e cupons, o ML considera dias inteiros. Preserve a data civil do site e interprete as respostas com `Z` ou deslocamento explícito como instantes. Não desloque o dia ao converter formatos.

| Família | Configuração e restrições |
| --- | --- |
| [SELLER_CAMPAIGN](https://developers.mercadolivre.com.br/pt_br/campanhas-do-vendedor) | Até 14 dias. Use `FLEXIBLE_PERCENTAGE`. O ML retirou `FIXED_PERCENTAGE` desta família em julho de 2025. Envie no PUT o tipo e os campos a atualizar. A data inicial fica bloqueada após o início. |
| [VOLUME](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br/campanhas-de-desconto-por-quantidade) | Informe `allow_combination` e `buy_quantity`. BNGM usa `pay_quantity` para pagar menos unidades. BNSP usa `discount_percentage` no conjunto e SPONTH na enésima unidade. Datas imutáveis. Em campanha programada, reenvie o conjunto completo de atributos ao mudar a regra. Em campanha ativa só muda o nome. O modelo antigo criado pelo ML foi descontinuado. As novas campanhas próprias são financiadas pelo vendedor. |
| [SELLER_COUPON_CAMPAIGN](https://developers.mercadolivre.com.br/pt_br/categorizacao-de-produtos/cupons-do-vendedor) | Exclusiva de MLB, até 31 dias. Informe `budget` e `min_purchase_amount`. Para `FIXED_AMOUNT`, use `fixed_amount`. Para `FIXED_PERCENTAGE`, use `fixed_percentage` e o teto de reembolso `max_purchase_amount`. `partial_coupon_code` é opcional. Sem código, qualquer comprador elegível pode usar o cupom. Ativa, permite alterar nome, término e aumentar orçamento. Acompanhe `used_coupons` e `remaining_budget`. O esgotamento do orçamento encerra a campanha. |

Os guias de SELLER_CAMPAIGN, PRICE_DISCOUNT e cupons exigem reputação verde, anúncio ativo, produto novo e exposição paga. Confirme as condições atuais por conta. O controle de descontos em quantidade e cupons pertence à campanha, portanto alterações nela podem afetar vários anúncios.

## Preço efetivo, contribuição e oportunidade

1. **Estabeleça a referência.** Consulte [o preço vencedor](https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao/api-de-precos) em `GET /items/{item_id}/sale_price?context=channel_marketplace`, fora da base de promoções. Compare o mesmo canal e nível de fidelidade. Use `amount`, moeda e data de referência. O `regular_amount` pode divergir do preço de tabela. Verifique se `metadata.promotion_id` identifica uma oferta antes de associá-lo a uma campanha.
2. **Separe o que o comprador paga do que o vendedor suporta.** Confira `benefits.meli_percent` e `benefits.seller_percent` na campanha ou `meli_percentage` e `seller_percentage` no item. Prefira valores monetários confirmados. Em [ofertas com boost](https://developers.mercadolivre.com.br/pt_br/gerenciar-ofertas), `total_price_for_boosted_offer` indica o preço ao comprador. `discount_meli_boost_amount` e `discount_meli_boosted_percentage` descrevem uma redução compensada nos custos de venda, independente do cofinanciamento base. Conte cada compensação uma vez.
3. **Simule os custos no preço proposto.** Em [custos por vender](https://developers.mercadolivre.com.br/pt_br/produto-consulta-de-usuarios/comissao-por-vender), `GET /sites/MLB/listing_prices` considera preço, categoria, tipo de anúncio e logística. `sale_fee_amount` já inclui a parte fixa. Para [frete](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/custos-de-envio), use `GET /users/{seller_id}/shipping_options/free` com anúncio ou dimensões, preço e condições logísticas da simulação. Confirme também custo unitário, embalagem e tributos aplicáveis.
4. **Compare cenários equivalentes.** A contribuição estimada é o valor pago pelo comprador mais os repasses confirmados, menos tarifas líquidas de bonificação, frete do vendedor, custo do produto e demais custos variáveis. Exiba a base usada para a margem percentual. Para cupons, simule o carrinho elegível e o teto de reembolso. Um preço zero na associação do cupom indica desconto no checkout. Para VOLUME, calcule a cesta inteira e a contribuição por unidade entregue.
5. **Classifique a oportunidade.** Mostre a diferença por unidade contra a venda atual, o estoque comprometido, o prazo e a qualidade dos dados. Com contribuições positivas, a razão entre contribuição atual e proposta indica quantas vezes o volume atual seria necessário para manter a contribuição total. Se faltam custos ou repasses, sinalize margem indeterminada. Um maior desconto ao comprador, isoladamente, não comprova maior retorno.
6. **Confira a venda realizada.** Em [pedidos](https://developers.mercadolivre.com.br/devcenter/gerenciamento-de-vendas), `GET /orders/{order_id}/discounts` detalha descontos, cupons e cashback. Compare `details[].items[].amounts.total` com `amounts.seller` para a quantidade da linha. Cruze `supplier.offer_id`, `funding_mode`, tarifas e envios quando disponíveis. Ajustes posteriores e reembolsos exigem conciliação própria.

## Confirmação, acompanhamento e falhas

- **Antes de gravar**, releia o convite ou oferta e valide conta, tipo, IDs, prazo, preços e estoque. Mostre o efeito e os riscos da ação específica. Se os dados mudarem entre prévia e confirmação, gere outra prévia. A validação é a mesma para a página e o MCP.
- **Após a resposta**, trate sucesso com corpo vazio quando aplicável e releia anúncio e campanha. Campanhas costumam passar de `pending` a `started` e `finished`. O item pode começar em `candidate`. Em desconto individual, `sync_requested` e `restore_requested` representam processamento. A oferta pode usar `programmed`, `active` ou `inactive` em `status.id`. Guarde o valor de origem. Diferencie `deadline_date` para adesão de `finish_date` da campanha e `end_date` do item.
- **Notificações.** Os tópicos [public_candidates e public_offers](https://developers.mercadolivre.com.br/pt_br/produto-consulta-de-usuarios/produto-receba-notificacoes) apontam para os GETs de candidato e oferta. Valide aplicativo, vendedor, tópico e caminho, registre e deduplique o evento, responda HTTP 200 em até 500 ms e processe a leitura em segundo plano. Para [entregas perdidas](https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes), consulte `GET /missed_feeds?app_id={app_id}&topic={topico}` fora da base, com histórico de até dois dias. Reconcilie periodicamente com a fonte.

| Resposta | Tratamento recomendado |
| --- | --- |
| 400 ou 422 | Leia `cause[]` e códigos específicos. `ERROR_CREDIBILITY_DISCOUNTED_PRICE` exige revisar o preço. Em Flex, `SELLER_AMOUNT_OUT_BOUNDS`, `FINAL_PRICE_OUT_BOUNDS` ou `flex_not_supported` exigem reconsultar as condições. |
| 401 ou 403 | Verifique validade do token, vínculo do vendedor e permissões do aplicativo. `PA_UNAUTHORIZED_RESULT_FROM_POLICIES` pode indicar permissão funcional ausente. |
| 404 | Confira recurso, conta e identificadores atuais. Preserve a diferença entre ausência de convite e falha de consulta. |
| 429, 5xx ou perda de conexão | Limite a concorrência e use espera progressiva em leituras. Se uma gravação ficou sem confirmação, consulte o estado remoto antes de decidir se cabe nova tentativa. |

## Limites e operações de maior alcance

O [guia geral](https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao/gerenciar-ofertas) também documenta duas ações com impacto além de uma oferta individual.

- `DELETE /items/{item_id}?app_version=v2` sem tipo remove ofertas em massa, com exceções documentadas para DOD e LIGHTNING. Bloqueie essa forma na remoção individual.
- A exclusão de participação automática usa GET e POST em `/exclusion-list/seller` para o vendedor. Para o anúncio, o guia mostra GET em `/exclusion-list/seller/{item_id}` e POST em `/exclusion-list/item` com `item_id`. O POST usa `exclusion_status` como string `"true"` ou `"false"`. Verifique a assimetria dos caminhos em ambiente autorizado antes de habilitar. A exclusão controla futuras adesões automáticas.

O catálogo geral e os guias específicos divergem em pontos como o financiamento de VOLUME e os exemplos antigos de subtipos. Alguns exemplos trazem IDs de outros países, parâmetros de teste ou datas incompatíveis com as próprias regras. Use o guia específico e o retorno atual da conta MLB. Onde não houver contrato claro, mantenha leitura e indisponibilize a gravação. Em particular, a documentação de SMART_LIGHTNING usa exemplos de outro site e não comprova habilitação para um vendedor brasileiro.
