# Liberação de acabados, pedidos e custos de produção

Este roteiro cobre a versão de Produtos, Estoque, Lotes, Etiquetas, Picking, Pedidos, Insumos e PCP. Use o [guia da operação](estoque-acabados.md) para os fluxos de negócio. Uma aprovação de código, uma migração, a publicação do aplicativo e uma autorização de escrita no ERP são decisões separadas.

## Preparar a janela

- [ ] Conferir o commit aprovado, o CI e o build, anotar o identificador do último deployment estável e indicar o responsável pela reversão. Conferir a conta e o projeto em cada console sem copiar credenciais para o PR.
- [ ] Confirmar o destino PostgreSQL operacional, a conexão TLS `BRSTEEL_OPERATIONAL_DATABASE_URL`, a CA se aplicável e a função dedicada de escrita. A conexão deve manter a sessão entre consultas, pois os bloqueios de movimentação usam a sessão. Conferir a prontidão do núcleo em `brsteel_import.state`. Não mudar `appConfig/operationalSource` para esta entrega.
- [ ] Manter o Firebase Admin do ambiente. Os modelos compartilhados usam `appSettings/inventoryLabels/templates` no Firestore. Conferir as permissões de Estoque, Vendas, Insumos e Produção por perfil. Não definir variáveis de emulador em produção.
- [ ] Conferir `BRSTEEL_BLING_ACCOUNT_ID` com a conta vinculada antes de classificar ou vincular itens. Deixar `BRSTEEL_FINISHED_ENTRY` ausente ou desativado. Reservas, consumo espelhado, entrada automática por OP e picking não devem enviar movimentos ao Bling.
- [ ] A consulta opcional de etiquetas externas depende do mapeamento `BRSTEEL_ML_STORES` para Mercado Livre ou de `BRSTEEL_MELHOR_ENVIO_TOKEN` e `BRSTEEL_MELHOR_ENVIO_AGENT` para Melhor Envio. Validar PDFs locais sem solicitar documentos externos durante a conferência inicial.
- [ ] Preservar o estoque existente. Não transportar snapshots, planilhas privadas, pedidos, lotes, classificações, tarifas, modelos nem OPs da prévia. Validar os vínculos reais de insumos e insumos a laser por conta, SKU, ID e depósito em uma etapa autorizada. Os gráficos podem iniciar vazios até existirem OPs concluídas com custos comparáveis.

## Banco antes do aplicativo

1. Em janela autorizada, comunicar a pausa e interromper as gravações pelo procedimento de manutenção do ambiente. Conferir a drenagem das requisições e das tarefas em andamento. Registrar uma cópia recuperável do banco com o manifesto compatível com o esquema atual e proteger separadamente os dados do Firestore. Consultar o [roteiro de backup e restauração](../supabase/operational/backup-restore.md).
2. Seguir a [cadeia operacional manual](../supabase/operational/README.md). Executar a [consulta de catálogo](../supabase/operational/conferir-acabados.sql) antes e depois. Confirmar os três papéis, as colunas anteriores `waits` e `waiting` e a cadeia do PCP até [fases de espera](../supabase/operational/migrations/20261210120000_pcp_waiting_phase.sql). Se houver aplicação parcial ou divergência, parar e reconciliar o catálogo. Os scripts não são idempotentes.
3. Aplicar somente os arquivos ausentes, em ordem, no banco operacional aprovado. Não usar `supabase db push` e não alterar as migrations de OAuth.

| Ordem | Arquivo | Resultado esperado |
| --- | --- | --- |
| 1 | [Acabados](../supabase/operational/migrations/20261215160000_finished_goods.sql) | Schema `brsteel_finished` com `products`, `lots`, `events`, RLS e sequência de eventos |
| 2 | [Reserva e consumo](../supabase/operational/migrations/20261216120000_pcp_materials.sql) | `production_orders.material_state` e índice de compromissos ativos |
| 3 | [Custo por hora](../supabase/operational/migrations/20261216140000_pcp_hourly_costs.sql) | `production_operations.hourly_rates` e `production_order_steps.cost_snapshot` |

4. Na consulta final, conferir tipos, RLS nas tabelas e quatro índices válidos. Em acabados, conferir as políticas `backup_reader`, `readers` e `writer`, leitura pelos três papéis e inserção pelo escritor. Atualização só em produtos e lotes, exclusão em nenhuma das três tabelas. Conferir os dois privilégios de sequência. A consulta inspeciona o catálogo e não comprova a identidade do projeto nem o acesso da aplicação.
5. Usar o novo manifesto de backup após as migrações. Confirmar a inclusão de acabados e PCP e conferir o backup em uma restauração isolada.

## Publicar e conferir

- [ ] Publicar o commit aprovado somente depois da conferência do banco. Confirmar o domínio e a versão servida. Manter a pausa enquanto se conferem as leituras.
- [ ] Conferir logo e menu lateral, Produtos, saldos por depósito, classificação, lotes, modelos e fila de pedidos. Conferir SKU pai, kit e variação em pedidos existentes sem confirmar separação. Não usar o piloto para gerar estoque fictício.
- [ ] Abrir Engenharia, OPs, Quadro e Custos. Confirmar a restrição de custos ao administrador. Comparar os totais por mês e por SKU com a tabela para o mesmo intervalo. Ausência de custos históricos não deve aparecer como custo zero.
- [ ] Se as leituras passarem, liberar gravações de forma coordenada e acompanhar erros, filas e pendências. Testar etiqueta e leitura no equipamento da fábrica com amostra autorizada. No primeiro fluxo real autorizado, conferir reserva, baixa, perdas, saldo líquido, lote único e histórico antes de ampliar o uso. Conferir manualmente os movimentos já refletidos no Bling.

## Se for necessário voltar

Se houver erro de esquema, permissão, saldo, custo ou duplicidade, manter ou retomar a pausa. Registrar os IDs afetados em canal privado. Quando ainda não houve gravações novas, restaurar o deployment anterior, manter as estruturas aditivas e conferir as telas antigas. Preservar o backup que inclui o novo esquema.

Se já houve gravações, levantar reservas, consumos pendentes, lotes, conferências, transferências e alterações de ficha. A versão antiga desconhece esses controles e pode liberar um saldo reservado. Reconciliar os registros antes de reabrir escritas ou aplicar uma correção compatível. Não apagar tabelas, repetir entradas ou restaurar o banco por cima de movimentos posteriores sem uma decisão específica de recuperação.
