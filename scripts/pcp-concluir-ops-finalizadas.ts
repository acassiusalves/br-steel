/**
 * Correção do chamado nº 8: conclui as OPs que ainda estão no quadro com todas as OS executadas.
 * Até o chamado nº 8, finalizar a última OS não concluía a OP. As que ficaram paradas assim saem por aqui, uma vez.
 *
 * O script só gera SQL, para aplicar com o Supabase CLI vinculado. Ele não lê nem grava banco:
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --check-sql
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --emit-sql /privado/concluir-ops.sql
 * Rodar o SQL de novo não conclui nada além do que já foi corrigido: as OPs concluídas deixam de ser elegíveis.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const s = 'brsteel_pcp';
export const CORRECTION_REASON = 'correcao-chamado-8';

/** OP ainda no quadro, com pelo menos uma OS e todas as OS executadas. */
const finished = `o.status in ('a_produzir', 'produzindo')
    and exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id)
    and not exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id and t.status <> 'executada')`;

/** Consulta só de leitura: quantas OPs a correção concluiria, por tipo, origem e coluna. */
export function checkSql(): string {
  return `select o.kind, o.origin, coalesce(p.name, 'A produzir') as coluna, count(*)::int as ops
from ${s}.production_orders o left join ${s}.production_phases p on p.id = o.phase_id
where ${finished}
group by 1, 2, 3 order by 1, 2, 3;
`;
}

/** Transação da correção: conclui as OPs, grava um evento `move` por OP e uma linha de auditoria para o lote, só gravada quando alguma OP foi concluída. */
export function concludeSql(): string {
  return `begin;
with alvo as (
  select o.id, coalesce(o.phase_id::text, 'a_produzir') as from_column
  from ${s}.production_orders o
  where ${finished}
  order by o.number
  for update of o
), concluidas as (
  update ${s}.production_orders o set status = 'concluido', phase_id = null, updated_at = now()
  from alvo where o.id = alvo.id
  returning o.id, alvo.from_column
), eventos as (
  insert into ${s}.production_order_events (order_id, kind, from_column, to_column, user_id, payload)
  select id, 'move', from_column, 'concluido', 'script', '{"automatic": true, "reason": "${CORRECTION_REASON}"}'::jsonb from concluidas
  returning order_id
)
insert into brsteel_write.audit (id, operation, user_id, source, target_collection, target_id)
select gen_random_uuid()::text, 'pcp.concludeFinishedOrders', 'script', 'web', 'pcp.orders', '${CORRECTION_REASON}'
where exists (select 1 from eventos);
commit;
`;
}

function main() {
  const { values } = parseArgs({ options: { 'check-sql': { type: 'boolean' }, 'emit-sql': { type: 'string' } } });
  if (values['check-sql']) { process.stdout.write(checkSql()); return; }
  if (values['emit-sql']) {
    writeFileSync(values['emit-sql'], concludeSql(), { mode: 0o600, flag: 'wx' });
    console.log(`SQL gerado em ${values['emit-sql']}. Confira antes com --check-sql e aplique com o Supabase CLI vinculado.`);
    return;
  }
  console.error('Informe --check-sql ou --emit-sql <arquivo>.');
  process.exit(2);
}

if (process.argv[1]?.endsWith('pcp-concluir-ops-finalizadas.ts')) main();
