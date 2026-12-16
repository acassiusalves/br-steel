-- A reserva e o histórico pertencem à OP e herdam as políticas de acesso do PCP.
begin;
alter table brsteel_pcp.production_orders add column material_state jsonb
  check (material_state is null or (jsonb_typeof(material_state) = 'object'
    and jsonb_typeof(material_state->'lines') = 'array'
    and jsonb_typeof(material_state->'events') = 'array'));
create index production_orders_materials_active on brsteel_pcp.production_orders(id)
  where material_state->>'committed' = 'true';
commit;
