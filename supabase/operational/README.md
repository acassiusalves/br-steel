# Banco operacional: preparação e piloto de leitura

> **Projeto atual: `mmewkphsrnttkzvpyddv`** (organização BR Steel), desde 11/11/2026. O que está datado de setembro neste documento se refere ao projeto antigo `mlumbvxpaqfzpdjnvzxc`. Ver a [migração do Supabase](../../docs/migracao-supabase-2026-11.md).

Esta pasta contém a base SQL e as ferramentas de importação do núcleo operacional. Por padrão, a aplicação e o MCP usam Firestore. O MCP também possui um seletor restrito para o piloto PostgreSQL descrito abaixo. O OAuth permanece na configuração Supabase existente; as migrations operacionais ficam fora da cadeia `supabase/migrations` para impedir aplicação incidental ao provedor de identidade.

O [piloto hospedado de 12/09/2026](../../docs/evidence/operational-postgres-hosted-pilot.md) copiou e conferiu 12.967 registros reais e mediu os leitores candidatos. Os acessos temporários foram revogados ao encerrar o ensaio. Não houve ativação dos leitores nos endpoints de produção. O [ensaio dos endpoints](../../docs/evidence/operational-postgres-endpoint-pilot.md) validou depois OAuth, perfis e leitura PostgreSQL pela Vercel de homologação; ao final, acessos e variáveis foram retirados e o deployment anterior foi restaurado.

O [ensaio do corte de 16/09/2026](../../docs/evidence/operational-postgres-cutover-rehearsal.md) executou a sequência inteira contra o destino hospedado — bloqueio, reconciliação de 13.063 registros e comparação com **divergência zero** — com o núcleo de produção parado por 10 min 15 s. Uma primeira tentativa revelou que o `reconcile` não alcançava o hospedado, defeito corrigido antes da segunda. A [prova de reversibilidade de 16/09/2026](../../docs/evidence/operational-postgres-reversibility.md) fechou o último item em aberto: a leitura passou a responder do PostgreSQL com a troca do registro na homologação e voltou ao estado anterior quando ele saiu.

## Verificação reproduzível

O [ensaio de backup/restauração](../../docs/evidence/operational-postgres-backup.md) validou o schema final e conteúdo da cópia hospedada em PostgreSQL local descartável. O [roteiro de recuperação](backup-restore.md) descreve a credencial separada, criptografia, conferência e revogação. Backups diários e armazenamento externo ainda precisam ser operacionalizados antes de produção.

Requisitos: Node.js 22, dependências de `npm ci`, Docker, Firebase CLI e Java 21. O script inclui o caminho Homebrew do Java no macOS; em outros ambientes, disponibilize `java` no `PATH`.

```sh
npm run test:postgres
# Opcional: requer Supabase CLI 2.114.0; usa configuração temporária independente do OAuth.
BRSTEEL_PG_ADVISORS=1 npm run test:postgres
```

O ensaio cria PostgreSQL 17.6 descartável, aplica a migration, verifica o catálogo e executa os testes com Firestore Emulator e dados sintéticos. Publica PostgreSQL somente em `127.0.0.1:55436` e usa o emulador em `127.0.0.1:8188`. A senha é aleatória, o contêiner tem memória/CPU limitadas e o contêiner e seu volume são removidos no encerramento normal, inclusive após falha de teste. Não interrompa o processo com `SIGKILL`, que impede a limpeza em `finally`.

O ensaio não inicia os serviços OAuth do Supabase nem lê credenciais de produção. Os advisors usam `sslmode=disable` exclusivamente para o PostgreSQL local sem TLS; isso não é uma configuração para o banco hospedado.

## Exportação e importação manual local

Com um emulador de demonstração já iniciado e um PostgreSQL local já provisionado com a migration:

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8188 node --import tsx scripts/operational-import.ts export-local /absolute/snapshot.json
# Defina BRSTEEL_PG_LOCAL_URL no ambiente, sem registrar a senha em arquivos versionados.
node --import tsx scripts/operational-import.ts import-local /absolute/snapshot.json
node --import tsx scripts/operational-import.ts verify-local /absolute/snapshot.json
```

A URL da CLI local deve apontar explicitamente para `127.0.0.1` ou `::1`, ter porta e usar o banco `brsteel_ops_local`, sem parâmetros extras. Essa CLI continua exclusiva do emulador/banco local. O arquivo exportado nasce com permissão `0600` e não substitui arquivo existente. A entrada de importação é limitada a 128 MiB; erros da CLI não imprimem documentos nem detalhes de conexão.

## Esta cadeia é aplicada à mão

**O registro de migrations do Supabase não é fonte de verdade para estes arquivos.** Eles são aplicados pelo SQL Editor do painel, e o painel não escreve em `supabase_migrations.schema_migrations` — só o CLI escreve. Conferido em 13/09/2026 no projeto `mlumbvxpaqfzpdjnvzxc`:

- O registro tem seis entradas; **duas migrations aplicadas não constam** (`operational_writer_role` e `operational_native_run`), embora seus objetos existam.
- As versões registradas **não coincidem** com os nomes dos arquivos: `operational_core` aparece como `20260912174636`, mas o arquivo é `20260912154522_operational_core.sql`. A divergência é anterior a essas duas.

Consequências:

- **Não rodar `supabase db push` nem `supabase db diff` contra esta cadeia.** O push acharia migrations pendentes e reaplicar `operational_writer_role` falha, porque o schema já existe.
- **Não tentar reconciliar o registro por número de versão.** Ele já divergiu; alinhar agora consolidaria uma correspondência inventada.
- Registrar entradas no livro-caixa à mão resolveria o sintoma e esconderia o fato. O fato é que a cadeia é manual, e este documento é onde isso fica dito.

A cadeia fica fora de `supabase/migrations` de propósito: aquela pertence ao provedor de identidade OAuth, e as operacionais não devem ser aplicadas junto com ela.

### Como saber o que está aplicado

Pelos objetos, não pelo registro. Cada consulta devolve o valor esperado quando a migration correspondente está aplicada:

| Migration | Consulta | Esperado |
| --- | --- | ---: |
| `operational_core` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_ops' and c.relkind='r' and c.relname in ('sales_orders','sales_order_items','stock_observations','supplies','supply_codes','inventory_movements','production_columns','production_counters','production_lots','production_lot_items','production_comments')` | 11 |
| `operational_read_models` | `select count(*) from information_schema.columns where table_schema='brsteel_ops' and table_name='stock_observations' and column_name in ('stock_read','observed_at_ms','sku_order')` | 3 |
| `operational_pilot_roles` | `select count(*) from pg_roles where rolname in ('brsteel_pilot_reader','brsteel_pilot_importer')` | 2 |
| `operational_copy_metadata` | `select count(*) from pg_constraint where conname='ready_copy_metadata'` | 1 |
| `operational_backup_role` | `select count(*) from pg_roles where rolname='brsteel_ops_backup'` | 1 |
| `operational_writer_role` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_write' and c.relkind='r'` | 2 |
| `operational_native_run` | `select count(*) from brsteel_import.runs where id = repeat('0', 64)` | 1 |
| `operational_history` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_ops' and c.relname in ('stock_observation_log','sku_weekly_demand') and c.relrowsecurity` | 2 |
| `pcp_engineering` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relkind='r' and c.relrowsecurity and c.relname not like 'product_sheet%'` | 11 |
| `pcp_product_sheets` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname in ('product_sheets','product_sheet_steps','product_sheet_components') and c.relrowsecurity` | 3 |
| `pcp_production_orders` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname in ('production_order_batches','production_orders','production_order_steps') and c.relrowsecurity` | 3 |
| `pcp_kanban` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname in ('production_order_losses','production_order_events') and c.relrowsecurity` | 2 |
| `support_tickets` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_support' and c.relname='tickets' and c.relrowsecurity` | 1 |
| `pcp_iapp_orders` | `select count(*) from information_schema.columns where table_schema='brsteel_pcp' and ((table_name='production_orders' and column_name in ('iapp_id','iapp_number','planned_start','planned_end')) or (table_name='production_order_steps' and column_name='imported'))` | 5 |
| `pcp_bling_products` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname='bling_products' and c.relrowsecurity` | 1 |
| `pcp_sales_invoices` | `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname in ('sales_invoices','sales_invoice_items','sales_item_products') and c.relrowsecurity` | 3 |
| `pcp_kanban_pilot` | `select (select count(*) from information_schema.columns where table_schema='brsteel_pcp' and table_name='production_phases' and column_name='asks_badge') + (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname='production_order_step_pauses' and c.relrowsecurity)` | 2 |
| `pcp_order_origins` | `select count(*) from information_schema.columns where table_schema='brsteel_pcp' and ((table_name='production_orders' and column_name in ('origin','bling_order_id','bling_order_number')) or (table_name='production_order_batches' and column_name='origin'))` | 4 |
| `pcp_worker_badge_normalized` | `select count(*) from pg_constraint where conname = 'workers_badge_format'` | 1 |
| `pcp_bling_queue_sources` | `select (select count(*) from information_schema.columns where table_schema='brsteel_pcp' and ((table_name='bling_products' and column_name in ('category_id','active','structure_stock_type','has_structure','queue_synced_at')) or (table_name='sales_invoices' and column_name='items_read_at'))) + (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='brsteel_pcp' and c.relname='sales_invoice_sync_state' and c.relrowsecurity)` | 7 |
| `pcp_waiting_phase` | `select count(*) from information_schema.columns where table_schema='brsteel_pcp' and ((table_name='production_phases' and column_name='waits') or (table_name='production_order_steps' and column_name='waiting'))` | 2 |

Em 13/09/2026 as sete devolviam o valor esperado no projeto antigo (`mlumbvxpaqfzpdjnvzxc`). No projeto atual, `mmewkphsrnttkzvpyddv`, as oito devolvem o valor esperado desde 11/11/2026: as sete primeiras foram aplicadas na migração do Supabase, e a oitava, `operational_history`, no mesmo dia, depois do merge do código que a usa. O projeto antigo não recebeu a oitava. A nona, `pcp_engineering` (cadastros do PCP), foi aplicada em 13/11/2026 pelo `supabase db query --linked`. A décima, `pcp_product_sheets` (fichas técnicas), a décima primeira, `pcp_production_orders` (OPs), e a décima segunda, `pcp_kanban` (Kanban de OPs), foram aplicadas no mesmo dia, pelo mesmo caminho.

`support_tickets` cria o schema `brsteel_support`, dos chamados de erros e melhorias. Ele nasce no PostgreSQL e fica fora da carga e da reconciliação, mas entra no backup operacional. Foi aplicada em `mmewkphsrnttkzvpyddv` em 13/11/2026, numa transação, com `supabase db query --linked -f`; a consulta da tabela devolveu 1, com as três políticas (writer, reader, backup_reader) e o gatilho `tickets_touch`.

`pcp_waiting_phase` (coluna de espera do Kanban, chamado nº 10) foi aplicada em `mmewkphsrnttkzvpyddv` em 10/12/2026, numa transação, com `supabase db query --linked -f`, antes do deploy do código que a usa. A verificação devolveu 2, a única fase com `waits` é a Check Q/Q Corte e nenhuma OS existente violava a regra nova `production_order_steps_timeline`.

Ao acrescentar uma migration nova, acrescente também a linha correspondente nesta tabela. Uma verificação que não cobre o arquivo novo não é verificação.

## Provisionamento do ensaio do corte

O [roteiro de provisionamento](cutover-rehearsal.md) lista, passo a passo, o que precisa ser provisionado antes do ensaio da etapa 5: as duas migrations posteriores ao piloto, o login temporário de runtime, a cópia nova dos dados reais e as variáveis de homologação. O código do corte já existe e está testado; o que falta é credencial.

## Ensaio hospedado

`scripts/operational-hosted-pilot.ts` oferece `import`, `verify` e `measure` com origem fixa `marketflow-9h4tg` e destino fixo `mmewkphsrnttkzvpyddv`. Usa snapshot novo produzido por `exportOperationalSnapshot` com a credencial da origem e validação dos tipos nativos. Não usar um JSON antigo como prova de compatibilidade.

```sh
# Configure um arquivo privado de ambiente fora do Git, com permissão 0600:
# BRSTEEL_PG_PILOT_IMPORTER_URL: login brsteel_pilot_importer, conexão direta ou pooler de sessão em 5432
# BRSTEEL_PG_PILOT_READER_URL: login brsteel_pilot_reader, pooler transacional em 6543
# BRSTEEL_PG_CA_FILE: certificado raiz obtido na configuração SSL do projeto
node --env-file=/absolute/private.env --conditions=react-server --import tsx scripts/operational-hosted-pilot.ts import /absolute/snapshot.json /absolute/import-report.json
node --env-file=/absolute/private.env --conditions=react-server --import tsx scripts/operational-hosted-pilot.ts verify /absolute/snapshot.json /absolute/verify-report.json
node --env-file=/absolute/private.env --conditions=react-server --import tsx scripts/operational-hosted-pilot.ts measure /absolute/snapshot.json /absolute/measure-report.json
```

Relatórios são criados de forma exclusiva (0600), contêm somente métricas/hashes e passam a `failed` em caso de erro. A medição exige a mesma cópia pronta no início/fim, usa cinco amostras sequenciais por consulta e um pool de uma conexão. Os contadores são bytes do protocolo PostgreSQL decodificado; não são egress faturado nem medição do caminho completo pela Vercel. Nenhum comando muda seletores de runtime.

As fábricas rejeitam `postgres`, outro projeto/banco, parâmetros que alterem TLS e pooler transacional no importador, que depende de lock de sessão. TLS verifica CA e hostname. Os papéis de piloto nascem sem login. Uma execução autorizada deve provisionar senha aleatória/expiração e associação somente a `brsteel_ops_reader` ou `brsteel_ops_importer`.

**O importador funciona sem herança.** `brsteel_pilot_importer` é criado `noinherit` pela migration, e no PostgreSQL 16+ a herança é propriedade da **associação**, não do papel. Sozinho, o login não enxerga privilégio nenhum, nem `usage` nos schemas. Todo código que usa esse login assume o papel numa transação, com `set local role brsteel_ops_importer`:
- o import, o `verify` e o `reconcile`;
- o `compare`, desde 12/11/2026;
- a conferência prévia do ensaio do corte;
- o retorno.

Isso exige só a opção `set` da associação, que vem por padrão. Não conceda `with inherit true`. A versão anterior deste README pedia essa concessão, mas no projeto atual a associação está com `inherit_option = false`, e a carga de 11/11/2026 e o ensaio do retorno de 12/11/2026 rodaram assim. `brsteel_pilot_reader` nasce `inherit`.

```sql
-- Deve devolver false e true: sem herança, com troca de papel.
select m.inherit_option, m.set_option from pg_auth_members m
join pg_roles g on g.oid = m.roleid join pg_roles r on r.oid = m.member
where r.rolname = 'brsteel_pilot_importer' and g.rolname = 'brsteel_ops_importer';
```

Ao terminar, desativar logins, remover senhas, revogar as associações e encerrar as sessões desses dois logins. Se `rolinherit` do importador tiver sido alterado durante o provisionamento, devolvê-lo a `noinherit`. Esse encerramento foi executado **pela metade** no primeiro ensaio: os logins foram desativados, mas as associações permaneceram e o papel de runtime continuou de pé até 15/09/2026. Conferir a lista inteira, não só a ausência de sessão.

O conector gera versões próprias no histórico hospedado, mapeadas na evidência do piloto. Não misturar essa cadeia com `supabase/migrations` nem aplicar `db push` incidentalmente ao projeto OAuth.

## Contrato e recuperação

O snapshot declara versão de formato, projeto de origem, instante de captura, todas as dez coleções permitidas e registros com coleção, ID original, versão e payload. Inclui vendas, observações de estoque, insumos, códigos de insumos, movimentos, colunas, lotes, itens, comentários e apenas os contadores anuais de lotes. Usuários e outras coleções ficam fora. Campos desconhecidos, nulos, zeros e a ordem de itens são preservados; referências inválidas interrompem a validação.

Timestamps Firestore são normalizados para texto ISO UTC com a precisão original, inclusive frações de nanossegundo. `updateTime` é guardado separadamente como inteiro decimal em nanossegundos. Outros tipos especiais não JSON são rejeitados. A conferência compara essa representação normalizada, não reconstrói instâncias JavaScript de `Timestamp`.

Exceção necessária para preservar as consultas atuais: a exportação rejeita `Timestamp`/`Date` nativos em campos lidos de vendas, insumos, movimentos e produção, e em `sku`, `nome` ou `webhookReceivedAt` do estoque. Os escritores atuais usam texto ISO nesses campos. Converter um legado nativo automaticamente poderia incluir um saldo antes ignorado, alterar filtros de movimentos ou mudar a precisão devolvida ao cliente. Corrija esses legados de forma explícita antes de exportar. Metadados de estoque não usados nas respostas ainda preservam timestamps precisos. Arquivos exportados por versões anteriores não comprovam essa condição: antes do piloto, faça uma nova exportação validada da origem, pois JSON antigo já perdeu a distinção entre texto e timestamp nativo.

O importador fixa a identidade de origem, impede execução concorrente e confirma dados e checkpoint na mesma transação de cada lote. Uma interrupção exige retomar o mesmo snapshot. Ao concluir, reconcilia ausências como exclusões da origem, relê todos os conteúdos e itens e só então libera a cópia para consulta. A exclusão da origem fica separada de qualquer flag de exclusão lógica no payload.

A migration `operational_read_models` adiciona projeção mínima de estoque e chave de consulta de limites de insumos. A normalização usa as regras JavaScript existentes para datas, saldos, SKU e ordenação; o SQL escolhe a última observação válida e aplica filtro/paginação. A conferência relê também as projeções. Para bancos locais criados antes dessa migration, a cópia é marcada como incompleta e o checkpoint ativo volta a zero: reaplique o mesmo arquivo de snapshot para reconstruí-la. O runtime candidato rejeita a cópia até essa reconstrução terminar.

Repetir um snapshot já concluído é um no-op; não reativa um snapshot histórico nem substitui a verificação independente. Execute `verify-local` para conferir o estado atual, inclusive após uma repetição. Uma cópia parcial fica indisponível para os adaptadores. Durante importações seguintes, uma leitura já iniciada pode terminar usando a versão consistente anterior.

## Acesso e limites

A migration [finished_goods](migrations/20261215160000_finished_goods.sql) cria o schema privado `brsteel_finished` com produtos, lotes e eventos. Aplique na ordem da cadeia operacional, antes de usar o novo manifesto de backup. Veja o [guia de estoque de acabados](../../docs/estoque-acabados.md).

Na sequência, [pcp_materials](migrations/20261216120000_pcp_materials.sql) registra o estado dos insumos na OP e [pcp_hourly_costs](migrations/20261216140000_pcp_hourly_costs.sql) preserva tarifas e custos por operação. A [conferência do catálogo](conferir-acabados.sql) é somente leitura. Consulte o [roteiro de liberação](../../docs/liberacao-acabados-pcp.md) antes de atualizar o aplicativo.

Os schemas privados `brsteel_ops` e `brsteel_import` têm 15 tabelas com RLS. O schema `brsteel_pcp` guarda os cadastros do PCP, que só existem no PostgreSQL, em 25 tabelas relacionais com RLS e os mesmos papéis (`production_order_step_pauses` guarda as pausas das OS no Kanban; `production_orders.origin` diz se a OP veio da fila, foi avulsa, saiu de um pedido de venda do Bling (com o número do pedido) ou da carga do iApp; `bling_products` guarda os dados do catálogo para as duas regras da fila; `sales_invoices`, `sales_invoice_items` e `sales_item_products` formam a cópia das NF-e de saída dos últimos 120 dias, de onde saem os vendidos do gerador de OP; `sales_invoice_sync_state` registra a cobertura da última listagem, inclusive quando o intervalo está vazio). Papéis sem login separam importação e leitura; `anon`, `authenticated` e `PUBLIC` não recebem acesso operacional. O papel de leitura não grava dados nem consulta o histórico interno de importações. Essas políticas protegem o acesso pelo backend: a autorização de cada usuário continua obrigatória nas operações do sistema. Elas não representam políticas individuais por usuário.

Os adaptadores candidatos implementam vendas, estoque, insumos, movimentações, produção e demanda. Estoque usa a última observação válida por SKU; produção retorna listas permitidas de campos, inclusive para identidades aninhadas; demanda agrega pedidos faturados e combina saldos e limites na mesma transação. Listagens SQL mantêm os cursores existentes, inclusive o avanço por documentos examinados quando a página de insumos omite registros sem nome. Os repositórios ativos da aplicação continuam exportando Firestore; somente usuários explicitamente selecionados no piloto MCP recebem os adaptadores PostgreSQL.

As operações mantêm as verificações de usuário, capacidade e página antes de chamar qualquer repositório. A aplicação web mantém o comportamento live/cache de estoque e demanda existente; o MCP continua consultando apenas dados salvos. As transações de negócio, unicidade de SKU, movimentação com saldo e contadores concorrentes deverão ser validados na etapa de gravações.

O export paginado não congela o Firestore. Uma carga real precisa validar registros legados e reconciliar alterações concorrentes antes de qualquer troca. O payload integral de pedidos e a projeção de itens ocupam espaço adicional: as medições do protótipo anterior não comprovam o tamanho deste schema. Medições reais de armazenamento, tráfego, latência e recuperação continuam sendo critérios para o piloto hospedado.


## Piloto nos endpoints MCP

O seletor `src/server/mcp/postgres-pilot.ts` é usado apenas pelo registro MCP. As ferramentas reaproveitam as mesmas operações e projeções autorizadas. O acesso atual do usuário, o consentimento, a revogação, o limite de chamadas e a auditoria continuam no Firebase; `consultar_meu_acesso` permanece uma consulta ao cadastro atual.

Variáveis exclusivas do servidor:

| Variável | Finalidade |
|---|---|
| `MCP_PG_PILOT_ENABLED` | `true` ativa a seleção; ausente ou `false` preserva Firestore. |
| `MCP_PG_PILOT_USER_IDS` | IDs locais separados por vírgula, além da política normal de acesso MCP. |
| `MCP_PG_PILOT_SNAPSHOT_HASH` | SHA-256 da cópia autorizada para o ensaio. |
| `MCP_PG_PILOT_EXPIRES_AT` | Prazo futuro de até 24 horas. |
| `MCP_PG_PILOT_DATABASE_URL` | Login temporário `brsteel_pilot_reader` no projeto fixado; nunca usar `postgres`. |
| `MCP_PG_PILOT_CA` | Certificado raiz para TLS com verificação de hostname. |

A cópia deve ter menos de 24 horas. `operational_copy_metadata` registra captura e conclusão no singleton privado; importações futuras atualizam esses campos junto com o estado de prontidão. Cada operação verifica prontidão, origem, hash e datas na mesma transação de leitura dos dados. Uma falha de PostgreSQL ou uma cópia divergente não aciona fallback para Firestore/Bling. O pool permite uma conexão por instância e consultas de até 30 segundos; o limite do login e do pooler também precisa ser considerado no piloto.

Respostas do piloto têm `source: postgres`, `asOf` igual à captura e `readCopy: { mode, sourceProject, snapshotHash, capturedAt, completedAt }`, além do aviso de cópia. Datas individuais do estoque são preservadas. Isso não transforma a exportação paginada do Firestore em uma fotografia transacional nem comprova atualização contínua.

`scripts/mcp-staging-proof.ts --preflight-only` verifica a configuração sem rede. Com `MCP_PG_PILOT_VERIFY=true` e o ambiente dedicado completo, a prova usa uma única conta sintética, lê a cópia real, verifica os perfis e remove seus dados de autenticação. Não lê arquivos de ambiente automaticamente. O operador deve fornecer o ambiente privado e `MCP_STAGING_VERIFY_USER_ID` igual ao único ID permitido no ensaio. O modo sem essa flag preserva a prova com dados sintéticos no Firestore.

A prova usa o SDK oficial MCP em HTTPS e mede bytes da resposta decodificada ao cliente; inclui os envelopes textual e estruturado e não equivale ao egress faturado pelo Supabase. O provedor OAuth compartilhado pode indicar a tela de consentimento de produção; nesse caso, o ensaio reconhece apenas essa URL exata e submete a autorização à sessão de homologação. Essa adaptação é registrada e não comprova o fluxo visual completo de conexão dentro do Claude.
