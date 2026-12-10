/**
 * Correções dos chamados nº 8 e nº 9: conclui as OPs que ficaram no quadro sem nada a fazer.
 * - Chamado nº 8: OP com todas as OS executadas. Até ele, finalizar a última OS não concluía a OP.
 * - Chamado nº 9: OP-mãe de corte sem parte aberta e com ao menos uma parte concluída. Até ele, a mãe ficava em
 *   "A produzir" para sempre e contava no "Em OP" do gerador.
 *
 * O script só gera SQL, para aplicar com o Supabase CLI vinculado. Ele não lê nem grava banco:
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --check-sql
 *   node --import tsx scripts/pcp-concluir-ops-finalizadas.ts --emit-sql /privado/concluir-ops.sql
 * Os dois critérios leem o estado de antes da execução: se o do nº 8 concluir a última parte de uma mãe, a mãe entra
 * na execução seguinte. Rodar o SQL de novo não conclui nada além do que já foi corrigido.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const s = 'brsteel_pcp';
export const REASON_FINISHED = 'correcao-chamado-8';
export const REASON_CORTE_MOTHER = 'correcao-chamado-9';

const onBoard = `o.status in ('a_produzir', 'produzindo')`;
/** Chamado nº 8: OP com pelo menos uma OS e todas as OS executadas. */
const finished = `exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id)
    and not exists (select 1 from ${s}.production_order_steps t where t.order_id = o.id and t.status <> 'executada')`;
/** Chamado nº 9: OP-mãe de corte sem parte aberta e com ao menos uma parte concluída. */
const corteMotherDone = `o.kind = 'corte' and o.parent_order_id is null
    and exists (select 1 from ${s}.production_orders c where c.parent_order_id = o.id and c.status = 'concluido')
    and not exists (select 1 from ${s}.production_orders c where c.parent_order_id = o.id and c.status in ('a_produzir', 'produzindo', 'suspenso'))`;
/** Motivo de cada OP: o do primeiro critério que ela cumpre, ou null. */
const reason = `case when ${finished} then '${REASON_FINISHED}' when ${corteMotherDone} then '${REASON_CORTE_MOTHER}' end`;

/** Consulta só de leitura: quantas OPs a correção concluiria, por motivo, tipo, origem e coluna. */
export function checkSql(): string {
  return `select o.motivo, o.kind, o.origin, coalesce(p.name, 'A produzir') as coluna, count(*)::int as ops
from (select o.*, ${reason} as motivo from ${s}.production_orders o where ${onBoard}) o
left join ${s}.production_phases p on p.id = o.phase_id
where o.motivo is not null
group by 1, 2, 3, 4 order by 1, 2, 3, 4;
`;
}

/**
 * Transação da correção: conclui as OPs, grava um evento `move` por OP com o motivo dela e uma linha de auditoria por
 * motivo presente no lote, só quando alguma OP foi concluída por ele.
 */
export function concludeSql(): string {
  return `begin;
with alvo as (
  select o.id, coalesce(o.phase_id::text, 'a_produzir') as from_column, ${reason} as motivo
  from ${s}.production_orders o
  where ${onBoard} and ((${finished}) or (${corteMotherDone}))
  order by o.number
  for update of o
), concluidas as (
  update ${s}.production_orders o set status = 'concluido', phase_id = null, updated_at = now()
  from alvo where o.id = alvo.id
  returning o.id, alvo.from_column, alvo.motivo
), eventos as (
  insert into ${s}.production_order_events (order_id, kind, from_column, to_column, user_id, payload)
  select id, 'move', from_column, 'concluido', 'script', jsonb_build_object('automatic', true, 'reason', motivo) from concluidas
  returning payload->>'reason' as motivo
)
insert into brsteel_write.audit (id, operation, user_id, source, target_collection, target_id)
select gen_random_uuid()::text, 'pcp.concludeFinishedOrders', 'script', 'web', 'pcp.orders', motivo
from (select distinct motivo from eventos) m;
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
