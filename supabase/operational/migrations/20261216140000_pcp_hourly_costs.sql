-- Tarifas por operação e memória do cálculo por OS. Não reprecifica ordens históricas.
begin;

alter table brsteel_pcp.production_operations add column hourly_rates jsonb
  check (hourly_rates is null or (
    jsonb_typeof(hourly_rates) = 'object' and hourly_rates ?& array['labor','energy','overhead']
    and jsonb_typeof(hourly_rates->'labor') = 'number' and (hourly_rates->>'labor')::numeric >= 0
    and jsonb_typeof(hourly_rates->'energy') = 'number' and (hourly_rates->>'energy')::numeric >= 0
    and jsonb_typeof(hourly_rates->'overhead') = 'number' and (hourly_rates->>'overhead')::numeric >= 0
  ));

alter table brsteel_pcp.production_order_steps add column cost_snapshot jsonb
  check (cost_snapshot is null or jsonb_typeof(cost_snapshot) = 'object');

commit;
