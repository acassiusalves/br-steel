import type { InventoryItem } from '@/types/inventory';
import type { SupplyMirror, SupplyRead } from '@/types/supply';

export function inventoryItem(supply: SupplyRead): InventoryItem {
  const finite = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? value : null;
  const estoqueAtual = finite(supply.estoqueAtual), estoqueMinimo = finite(supply.estoqueMinimo), precoCusto = finite(supply.precoCusto);
  return { supply, estoqueAtual, estoqueMinimo,
    valorEmEstoque: estoqueAtual === null || precoCusto === null ? null : Math.max(0, estoqueAtual) * precoCusto,
    status: estoqueAtual === null ? 'desconhecido' : estoqueAtual <= 0 ? 'esgotado'
      : estoqueMinimo === null ? 'desconhecido' : estoqueAtual < estoqueMinimo ? 'baixo' : 'em_estoque' };
}

export type StockRow = InventoryItem & {
  local?: SupplyRead;
  remote?: SupplyMirror;
  lotDeposit?: number;
  source: 'local' | 'bling';
  virtual: number | null;
  location?: string;
  issue?: string;
};

export function combineStock(local: InventoryItem[], mirrors: SupplyMirror[], filter: number | null) {
  const bySku = new Map<string, SupplyMirror[]>();
  const localCounts = new Map<string, number>();
  for (const r of mirrors) if (!r.parent) bySku.set(r.sku, [...(bySku.get(r.sku) ?? []), r]);
  for (const { supply: s } of local) if (s.codigo) localCounts.set(s.codigo, (localCounts.get(s.codigo) ?? 0) + 1);
  const rows: StockRow[] = [];

  function add(s?: SupplyRead, mirror?: SupplyMirror) {
    const link = s?.stockControl;
    const source = s ? link?.source ?? 'local' : 'bling';
    if (source === 'local' && filter !== null) return;
    const sku = s?.codigo ?? mirror?.sku ?? '';
    const matches = bySku.get(sku) ?? [];
    const duplicate = matches.length > 1 || (localCounts.get(sku) ?? 0) > 1;
    const remote = duplicate ? undefined : matches.find(r => !link || (link.account === r.account && link.blingId === r.id));
    if (s && source === 'local') {
      rows.push({ ...inventoryItem(s), local: s, remote, source, virtual: null,
        issue: duplicate || (link && !remote) ? 'Revise o vínculo do SKU' : undefined });
      return;
    }

    const fixed = link?.deposit ?? null;
    if (filter !== null && fixed !== null && filter !== fixed) return;
    const target = filter ?? fixed;
    const locations = remote?.locations.filter(d => d.id === target) ?? [];
    const location = locations.length === 1 ? locations[0] : undefined;
    if (filter !== null && !location && fixed === null) return;
    const reading = target === null ? remote : location;
    const issue = !remote || remote.unavailable ? 'Revise a classificação e o vínculo' :
      !reading ? 'Depósito indisponível' : reading.physical == null ? 'Saldo físico indisponível' : undefined;
    const item = inventoryItem({
      id: s?.id ?? 'bling-' + mirror?.id, nome: s?.nome ?? mirror?.name ?? sku, codigo: sku,
      unidade: s?.unidade, estoqueAtual: reading?.physical ?? undefined,
      estoqueMinimo: s?.estoqueMinimo ?? remote?.min, precoCusto: s?.precoCusto ?? remote?.cost,
    });
    rows.push({ ...item, remote, local: s, source, virtual: reading?.virtual ?? null, issue,
      location: target === null ? 'Todos os depósitos' : location?.name ?? 'Depósito ' + target });
  }
  for (const item of local) add(item.supply);
  for (const r of mirrors) if (!r.parent && !localCounts.has(r.sku)) add(undefined, r);
  return rows.sort((a, b) => a.supply.nome.localeCompare(b.supply.nome, 'pt-BR'));
}
