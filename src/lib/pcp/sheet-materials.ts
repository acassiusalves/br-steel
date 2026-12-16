import type { SheetInput } from '@/server/persistence/pcp-engineering-contract';

export function validSheetQuantity(n: number) {
  return Number.isFinite(n) && n > 0 && n <= 1_000_000 && Number(n.toFixed(5)) === n;
}

export function materialError(sheet: SheetInput): string | null {
  if (!validSheetQuantity(sheet.baseQuantity)) return 'Informe uma quantidade base positiva de até 1.000.000 com até cinco casas decimais.';
  if (sheet.lossPercent != null && (sheet.lossPercent < 0 || sheet.lossPercent >= 100))
    return 'Informe a perda prevista entre 0 e menos de 100%.';
  if (sheet.steps.some(step => step.plannedMinutes != null && (!Number.isFinite(step.plannedMinutes) ||
    step.plannedMinutes < 0 || step.plannedMinutes > 1000000 || Number(step.plannedMinutes.toFixed(5)) !== step.plannedMinutes)))
    return 'Confira os minutos previstos. Use até cinco casas decimais.';
  const operations = new Set(sheet.steps.map(s => s.operationId));
  const components = new Set(sheet.components.map(c => c.componentSku.trim()));
  const seen = new Set<string>();
  for (const m of sheet.materials ?? []) {
    if (m.plannedCost != null && (!Number.isFinite(m.plannedCost) || m.plannedCost <= 0 || m.plannedCost > 100000000 ||
      Number(m.plannedCost.toFixed(8)) !== m.plannedCost)) return 'Informe um preço positivo com até oito casas decimais para ' + m.sku + '.';
    if (!m.unit.trim()) return 'Informe a unidade de ' + m.sku + '.';
    if (!validSheetQuantity(m.quantity)) return 'Informe uma quantidade positiva de até 1.000.000 com até cinco casas decimais para ' + m.sku + '.';
    if (m.sku === sheet.sku.trim()) return 'O produto não pode ser insumo da própria ficha.';
    if (components.has(m.sku)) return m.sku + ' já aparece na estrutura de componentes. Revise antes de salvar.';
    if (m.operationId && !operations.has(m.operationId)) return 'Escolha uma operação do roteiro para ' + m.sku + '.';
    const key = JSON.stringify([m.sku, m.operationId]);
    if (seen.has(key)) return 'Insumo repetido na mesma operação. Ajuste a quantidade de ' + m.sku + '.';
    seen.add(key);
  }
  return null;
}
