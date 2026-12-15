# Produtos, estoque de acabados e picking

## Consultar e cadastrar

Em **Produtos**, filtre a grade por SKU, GTIN, nome, associação ou situação. O CSV segue a seleção. Abra a linha para conferir os dados técnicos, saldos, vendas faturadas no período e OPs abertas, conforme as permissões. O saldo virtual total pode incluir outros depósitos. Produtos e Saldos atualizam a consulta a cada cinco minutos enquanto visíveis. A leitura geral usa a mesma combinação de cache e observações de webhook do Estoque. O depósito dos acabados tem leitura própria.

Em **Estoque → Produtos acabados → Cadastro**, confirme o SKU exato de um produto final ou kit. O cadastro é interno. O administrador classifica o item e define uma única fonte e um depósito por SKU. Mantenha variações em códigos separados e use o grupo para exibi-las juntas. Para controle Bling, confira o ID e a conta da conexão atual. Um SKU ambíguo, inativo ou com estrutura incompatível exige revisão. Cadastre os componentes antes do kit virtual e revise a composição se ela mudar. O kit físico recebe um lote próprio. A capacidade dos kits virtuais usa os lotes disponíveis dos componentes, que podem estar em outros kits.

A tela requer acesso web a Estoque. Receber uma OP exige perfil de gestão ou operador com acesso à produção. O picking exige ainda acesso a Vendas. O administrador configura vínculos, abertura, entradas externas, confirmações, transferências, inventário, estorno e devolução. Somente o administrador vê custos. A rotina não cria produtos no ERP nem abre OPs.

## Conferir entrada e imprimir

1. Na implantação, fixe uma data de corte por depósito, confira pedidos em trânsito e conte as unidades físicas. Em **Receber → Abertura de saldo**, registre só a parte sem lote. O sistema compara o físico informado com o depósito Bling quando aplicável. Não há envio na abertura.
2. Para uma OP semanal principal concluída, escolha uma parcela até o saldo líquido de perdas e recebimentos anteriores. Use referência única por SKU e parcela. Para acabados externos, informe o documento. Um serial exige uma única unidade.
3. Um lote local entra ativo. No modo Bling, o lote nasce pendente. Em **Lotes**, confira o lançamento pelo documento, código do lote, conta, depósito e quantidade antes de informar o comprovante. A conciliação verifica o saldo físico. O saldo sozinho não comprova qual lançamento ocorreu.
4. Em **Etiquetas**, selecione o lote, as cópias e o formato térmico de 80 × 50 mm ou A4. Imprima a 100% ou salve como PDF. O CODE128 identifica o lote. Cópias repetem o código. Para rastrear uma única peça, use um lote de uma unidade com serial. O histórico registra a solicitação de impressão mesmo quando o diálogo é cancelado.

## Conferir saída e corrigir

- Consulte o número do pedido ou use `#` seguido do ID. Leia SKU ou GTIN para alocação FIFO. Leia lote ou serial para identificar uma origem exata. Informe o volume e a quantidade. A conferência completa registra os lotes usados e a liberação interna para expedição. A venda no Bling continua responsável pela baixa oficial. O picking nunca envia uma saída ao ERP.
- Para estoque Bling, o físico deve coincidir com os lotes ativos antes ou depois da baixa deste pedido. Outras diferenças exigem conciliação. A falha de conexão mantém a fonte configurada. Para o modo local, confirme antes do piloto como evitar baixa comercial duplicada no ERP.
- Em **Histórico**, pesquise pedido, SKU, OP, lote, serial ou operador. Estorne uma conferência indevida integralmente uma vez. Registre uma devolução física com quantidade, lote e comprovante. Cancelar a venda no ERP é uma ação separada.
- Em **Transferência**, reserve o saldo integral. O picking e os ajustes ficam suspensos. Movimente fisicamente e concilie o ERP antes de confirmar o destino. Cancele a reserva apenas com a origem recomposta. Para inventário, informe a contagem do lote e uma referência única. Se houver unidades acima da entrada original, identifique a origem de um novo lote.
- Em **Custos**, compare o custo comercial elegível do próprio SKU com o custo informado ou a referência Bling registrada na entrada. A média pondera as quantidades originais com custo conhecido. O picking registra o custo dos lotes consumidos e exclui conferências estornadas do acumulado. O total é anterior a devoluções. O custo industrial precisa ser informado pela fábrica. Valores desconhecidos aparecem como traço.

## Ambiente e liberação

Use o [guia local](desenvolvimento-local.md) e a [cadeia PostgreSQL operacional](../supabase/operational/README.md). A [migration de acabados](../supabase/operational/migrations/20261215160000_finished_goods.sql) cria três tabelas com RLS. O backup atual inclui as três e a restauração reconhece também os dois manifestos anteriores. Sem a migration, a consulta sinaliza indisponibilidade e bloqueia movimentações. Os pedidos continuam usando o seletor de fonte da aplicação.

Antes de cadastrar itens Bling, defina o identificador estável `BRSTEEL_BLING_ACCOUNT_ID` da única conta conectada. A identificação é de configuração e precisa ser conferida com a credencial ligada ao sistema. Não alterne contas com lotes em aberto. Sem configuração, a leitura usa o identificador interno `principal`.

O envio de entrada fica desligado por padrão e indisponível no emulador. Qualquer ativação exige escopo próprio, conta validada, depósito, procedimento de baixa e autorização. Apenas com o identificador explícito e `BRSTEEL_FINISHED_ENTRY=enabled` o administrador pode digitar a confirmação do lote para uma tentativa real de entrada. Uma falha de comunicação mantém o lote pendente e não autoriza repetição. Verifique no Bling antes de conciliar ou anular. A confirmação manual de uma entrada existente dispensa o envio.

Para validar com dados sintéticos, siga o [guia de qualidade](qualidade.md). As suítes `npm run test:vitest` e `npm run test:postgres` cobrem o Bling simulado e a concorrência no banco descartável. Uma OP de 100 com três perdas permite parcelas de 60 e 37. Separar 65 consome 60 e cinco. O estorno recupera 97. Antes de um piloto, valide a etiqueta no equipamento da fábrica, a configuração de baixa e os pedidos em trânsito com os responsáveis.
