import 'server-only';
import type { Pool } from 'pg';
import { orderCost } from '@/lib/pcp/material-cost';
import type { CostOrder } from '@/lib/pcp/cost-dashboard';
import { executedStepsSql } from './production-time-cost';
import { cutGroupSql } from './postgres-pcp-parts';
import { postgresOnlyRepository } from './source';

export const createProductionCostsRepository = (pool: Pool) => ({
  async completed(from: string, to: string): Promise<CostOrder[]> {
    // A data do movimento é estável mesmo quando a conferência de estoque atualiza a ordem.
    // Uma linha por OP, inclusive em perda total ou recebimentos parciais.
    const { rows } = await pool.query(`
      with done as (
        select order_id, max(created_at) as completed
        from brsteel_pcp.production_order_events
        where kind='move' and to_column='concluido'
        group by order_id
      )
      select o.number, o.sku, o.description, o.quantity, o.material_state,
        to_char(d.completed at time zone 'America/Sao_Paulo','YYYY-MM-DD') as day,
        b.params->'brSteelRecipes'->(o.sheet_id::text) as recipe,
        ${executedStepsSql} as steps,
        coalesce((select sum(quantity) from brsteel_pcp.production_order_losses where order_id=o.id),0) as losses,
        array(select l.code from brsteel_finished.lots l where l.sku=o.sku and l.body->>'op'=o.id::text
          and l.body->>'status'<>'void' order by l.code) as lots,
        -- A baixa de semiacabado guarda a requisição de estoque na OP consumidora.
        -- A mesma requisição pode ter retirado peças de vários lotes.
        array(
          select jsonb_build_object('lot', piece->>'lot', 'sku', piece->>'sku',
            'quantity', piece->'quantity', 'lineCents', piece->'lineCents')
          from jsonb_array_elements(o.material_state->'events') ev
          join brsteel_finished.events movement on movement.request =
            case when ev->>'movement' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
              then (ev->>'movement')::uuid end
          cross join lateral jsonb_array_elements(movement.body->'lines') piece
          where ev->>'action'='consume' and movement.body->>'action'='consume'
            and piece->>'sku'=ev->>'sku' and piece->>'lineCents' is not null
        ) as consumed_lots
      from done d join brsteel_pcp.production_orders o on d.order_id=o.id
      left join brsteel_pcp.production_order_batches b on b.id=o.batch_id
      where o.status='concluido' and not ${cutGroupSql}
        and d.completed >= ($1::date::timestamp at time zone 'America/Sao_Paulo')
        and d.completed < (($2::date + 1)::timestamp at time zone 'America/Sao_Paulo')
      order by d.completed desc, o.number desc`, [from, to]);
    return rows.map(row => {
      const losses = Number(row.losses);
      const good = Math.max(0, Number((Number(row.quantity) - losses).toFixed(8)));
      const settled = row.material_state?.phase === 'settled';
      const cost = orderCost(settled ? row.material_state : null, good, losses, row.steps, row.recipe);
      return { number: Number(row.number), sku: row.sku, name: row.description || row.sku, day: row.day,
        lots: row.lots, consumedLots: row.consumed_lots, settled, cost };
    });
  },
});

export const productionCosts = postgresOnlyRepository(createProductionCostsRepository);
