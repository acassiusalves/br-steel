-- Diagnóstico manual de catálogo. Não aplica migrations nem consulta dados comerciais.
begin transaction read only;

select current_database() as banco, current_user as usuario, current_setting('server_version') as versao;

with expected(name) as (
  values ('brsteel_ops_reader'), ('brsteel_ops_writer'), ('brsteel_ops_backup')
)
select name as papel, r.oid is not null as existe
from expected left join pg_roles r on r.rolname = expected.name;

with expected(relation, field, field_type) as (
  values
    ('production_phases', 'waits', 'boolean'),
    ('production_order_steps', 'waiting', 'boolean'),
    ('production_orders', 'material_state', 'jsonb'),
    ('production_operations', 'hourly_rates', 'jsonb'),
    ('production_order_steps', 'cost_snapshot', 'jsonb')
)
select e.relation as tabela, e.field as coluna, e.field_type as esperado,
       format_type(a.atttypid, a.atttypmod) as encontrado, c.relrowsecurity as rls
from expected e
left join pg_class c on c.oid = to_regclass('brsteel_pcp.' || e.relation)
left join pg_attribute a on a.attrelid = c.oid and a.attname = e.field and not a.attisdropped;

with expected(name) as (values ('products'), ('lots'), ('events'))
select e.name as tabela, c.oid is not null as existe, c.relrowsecurity as rls,
       has_table_privilege('brsteel_ops_reader', c.oid, 'SELECT') as leitura,
       has_table_privilege('brsteel_ops_backup', c.oid, 'SELECT') as backup,
       has_table_privilege('brsteel_ops_writer', c.oid, 'SELECT') as consulta_escritor,
       has_table_privilege('brsteel_ops_writer', c.oid, 'INSERT') as inserir,
       has_table_privilege('brsteel_ops_writer', c.oid, 'UPDATE') as atualizar,
       has_table_privilege('brsteel_ops_writer', c.oid, 'DELETE') as excluir,
       (select string_agg(p.polname, ', ' order by p.polname)
        from pg_policy p where p.polrelid = c.oid) as politicas
from expected e left join pg_class c on c.oid = to_regclass('brsteel_finished.' || e.name);

with expected(name) as (
  values ('brsteel_finished.serial_unique'), ('brsteel_finished.lots_product'),
         ('brsteel_finished.events_order'), ('brsteel_pcp.production_orders_materials_active')
)
select name as indice, i.indisvalid as valido
from expected left join pg_index i on i.indexrelid = to_regclass(name);

select to_regnamespace('brsteel_finished') is not null as schema_acabados,
       has_sequence_privilege('brsteel_ops_writer', to_regclass('brsteel_finished.events_seq_seq'), 'USAGE') as gerar_eventos,
       has_sequence_privilege('brsteel_ops_backup', to_regclass('brsteel_finished.events_seq_seq'), 'SELECT') as copiar_sequencia;
rollback;
