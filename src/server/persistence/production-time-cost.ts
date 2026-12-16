import 'server-only';
import type { PoolClient } from 'pg';
import { productiveTime } from '@/lib/pcp/time-cost';

// Mesma gravação do início por crachá, em grupo ou pela seleção de funcionário.
export const startExecution = `update brsteel_pcp.production_order_steps s
  set status = 'em_execucao', worker_id = $2, started_at = now(),
      cost_snapshot = jsonb_build_object('name', op.name, 'rates', op.hourly_rates)
  from brsteel_pcp.production_operations op where s.id = $1 and op.id = s.operation_id`;

export async function finishExecution(db: PoolClient, stepId: string, notes: string | null) {
  // A pausa aberta já foi encerrada pela mesma transação. now() é estável até o commit.
  const { rows: [row] } = await db.query(`select t.started_at, now() as stop, op.name,
      (select json_agg(json_build_object('start', paused_at, 'end', resumed_at))
        from brsteel_pcp.production_order_step_pauses where step_id=t.id) pauses,
      (select json_agg(json_build_object('weekday',weekday,'startsAt',to_char(starts_at,'HH24:MI'),
        'endsAt',to_char(ends_at,'HH24:MI'))) from brsteel_pcp.work_periods) periods,
      (select json_agg(day::text) from brsteel_pcp.holidays) holidays
    from brsteel_pcp.production_order_steps t join brsteel_pcp.production_operations op on op.id=t.operation_id
    where t.id=$1`, [stepId]);
  const timing = productiveTime(row.started_at, row.stop, row.pauses ?? [], row.periods ?? [], new Set(row.holidays ?? []));
  await db.query(`update brsteel_pcp.production_order_steps set status = 'executada', finished_at = now(), notes = $2,
    cost_snapshot = coalesce(cost_snapshot, jsonb_build_object('name',$3::text,'rates',null)) || $4::jsonb where id = $1`,
    [stepId, notes, row.name, timing]);
}

// OS de espera não geram custo. Ordens antigas inteiramente sem apontamentos de custo ficam como estavam.
export const executedStepsSql = `(select json_agg(jsonb_build_object('operationId',s.operation_id) || coalesce(s.cost_snapshot,
    jsonb_build_object('name',op.name,'rates',null,'activeMs',null,'pausedMs',0,'calendar',false)) order by s.position)
  from brsteel_pcp.production_order_steps s join brsteel_pcp.production_operations op on op.id=s.operation_id
  where s.order_id=o.id and s.status='executada' and not s.waiting
  having count(s.cost_snapshot)>0)`;
