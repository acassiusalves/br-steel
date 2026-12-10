-- Coluna de espera (chamado nº 10): numa fase marcada com `waits`, a OS começa sozinha quando o card entra e termina
-- quando ele sai para a próxima fase. A OS de espera (`waiting`) não tem funcionário: ninguém a executa.
begin;

alter table brsteel_pcp.production_phases add column waits boolean not null default false;
update brsteel_pcp.production_phases set waits = true where name = 'Check Q/Q Corte';

alter table brsteel_pcp.production_order_steps add column waiting boolean not null default false;
alter table brsteel_pcp.production_order_steps drop constraint production_order_steps_timeline;
alter table brsteel_pcp.production_order_steps add constraint production_order_steps_timeline check (
  (status = 'aberto' and worker_id is null and started_at is null and finished_at is null)
  or (status = 'em_execucao' and finished_at is null
      and ((worker_id is not null and started_at is not null)
        or (imported and worker_id is null and started_at is null)
        or (waiting and worker_id is null and started_at is not null)))
  or (status = 'executada'
      and ((worker_id is not null and started_at is not null and finished_at is not null and finished_at >= started_at)
        or (imported and worker_id is null and started_at is null)
        or (waiting and worker_id is null and started_at is not null and finished_at is not null and finished_at >= started_at))));

commit;
