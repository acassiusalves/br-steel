-- Dados próprios da fábrica. Não fazem parte da cópia de pedidos e observações do Firestore.
begin;
create schema brsteel_finished;
revoke all on schema brsteel_finished from public;
grant usage on schema brsteel_finished to brsteel_ops_reader, brsteel_ops_writer, brsteel_ops_backup;
create table brsteel_finished.products (
 sku text primary key, body jsonb not null check (body->>'sku' = sku and body->>'owner' in ('local','bling'))
);
create table brsteel_finished.lots (
 code text primary key, sku text not null references brsteel_finished.products,
 body jsonb not null check (body->>'sku'=sku and body->>'code'=code
   and (body->>'remaining')::integer between 0 and (body->>'quantity')::integer)
);
create unique index serial_unique on brsteel_finished.lots (upper(body->>'serial'))
 where body->>'serial' is not null and body->>'status'<>'void';
create index lots_product on brsteel_finished.lots (sku);
create table brsteel_finished.events (
 seq bigint generated always as identity primary key,
 request uuid unique not null, fingerprint text not null, body jsonb not null
);
create index events_order on brsteel_finished.events ((body->>'order'));
do $$
declare t text;
begin
 foreach t in array array['products','lots','events'] loop
   execute format('alter table brsteel_finished.%I enable row level security', t);
   execute format('create policy writer on brsteel_finished.%I for all to brsteel_ops_writer using (true) with check (true)', t);
   execute format('create policy readers on brsteel_finished.%I for select to brsteel_ops_reader using (true)', t);
   execute format('create policy backup_reader on brsteel_finished.%I for select to brsteel_ops_backup using (true)', t);
 end loop;
end $$;
grant select on all tables in schema brsteel_finished to brsteel_ops_reader, brsteel_ops_writer, brsteel_ops_backup;
grant insert, update on brsteel_finished.products, brsteel_finished.lots to brsteel_ops_writer;
grant insert on brsteel_finished.events to brsteel_ops_writer;
grant usage on sequence brsteel_finished.events_seq_seq to brsteel_ops_writer;
grant select on sequence brsteel_finished.events_seq_seq to brsteel_ops_backup;
commit;
