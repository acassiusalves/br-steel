import 'server-only';
import { blingGetWithoutRefresh as get } from './bling';
import { eligibleProductCost } from '@/server/persistence/promotion-supply-catalog';
import type { Balance, CatalogItem, Product } from '@/lib/finished/model';
import { OperationError } from '@/server/operations/common';
const BASE = 'https://api.bling.com.br/Api/v3';
export const account = () => process.env.BRSTEEL_BLING_ACCOUNT_ID?.trim() || 'principal';
type Raw = {
  id: number;
  codigo: string;
  nome: string;
  unidade?: string;
  tipo: string;
  formato: string;
  situacao: string;
  gtin?: string;
  precoCusto?: number;
  estoque?: { minimo: number; maximo: number };
  estrutura?: { tipoEstoque?: string; componentes?: { produto?: { id?: number }; quantidade?: number }[] };
};
const fail = (): never => {
  throw new OperationError('BLING_UNAVAILABLE', 'Confira o vínculo, a estrutura e o depósito no Bling.', 409);
};
function item(row: Raw, conflict = false): CatalogItem {
  return {
    sku: row.codigo,
    name: row.nome,
    unit: row.unidade?.trim(),
    id: Number(row.id),
    gtin: row.gtin,
    active: row.tipo === 'P' && row.situacao === 'A',
    format: row.formato,
    conflict,
    physical: null,
    virtual: null,
    asOf: new Date().toISOString(),
    min: row.estoque?.minimo,
    max: row.estoque?.maximo,
    cost: conflict ? undefined : eligibleProductCost(row),
  };
}
export function catalogFromRows(rows: Raw[]) {
  const unique = new Map<string, CatalogItem>();
  // Uma exclusão histórica não substitui um cadastro vigente com outro ID.
  // Dois cadastros não excluídos ainda tornam o SKU ambíguo.
  const current = new Set(rows.filter(r => r?.situacao !== 'E').map(r => r?.codigo));
  for (const row of rows) {
    if (row?.situacao === 'E' && current.has(row.codigo)) continue;
    if (row?.codigo && Number.isSafeInteger(Number(row.id)) && Number(row.id) > 0)
      unique.set(row.codigo, item(row, unique.has(row.codigo)));
  }
  return [...unique.values()];
}
export async function verifiedProduct(sku: string, id: number) {
  const query = new URLSearchParams({ criterio: '5', 'codigos[]': sku, limite: '100' });
  const rows = (await get(BASE + '/produtos?' + query)).data as Raw[];
  if (!Array.isArray(rows) || rows.length >= 100) return fail();
  const matches = rows.filter((r) => r.codigo === sku);
  if (matches.length !== 1 || Number(matches[0].id) !== id) return fail();
  const row = (await get(BASE + '/produtos/' + id)).data as Raw;
  if (!row || Number(row.id) !== id || row.codigo !== sku || !item(row).active || !item(matches[0]).active)
    return fail();
  if (
    row.formato !== matches[0].formato ||
    (row.formato === 'S' && (row.estrutura?.tipoEstoque || row.estrutura?.componentes?.length))
  )
    return fail();
  if (row.formato !== 'S' && row.formato !== 'E') return fail();
  if (row.formato === 'E' && !['V', 'F'].includes(row.estrutura?.tipoEstoque ?? '')) return fail();
  const kind: Product['kind'] = row.formato === 'E' && row.estrutura?.tipoEstoque === 'V' ? 'virtual' : 'final';
  return { item: item(matches[0]), kind, components: row.estrutura?.componentes ?? [] };
}
type Reading = { saldoFisicoTotal?: number; saldoVirtualTotal?: number; produto: { id: number }; depositos?: { id: number; saldoFisico?: number; saldoVirtual?: number }[] };
export async function readBlingBalances(ids: number[], mode: 'inventory' | 'supplies') {
  const balances = new Map<number, { physical: number | null; virtual: number | null; asOf: string;
    locations: import('@/types/supply').SupplyLocation[] }>();
  for (let start = 0; start < ids.length; start += 50) {
    const batch = ids.slice(start, start + 50);
    const query = new URLSearchParams();
    for (const id of batch) query.append('idsProdutos[]', String(id));
    let rows: Reading[];
    try {
      rows = (await get(BASE + '/estoques/saldos?' + query)).data as Reading[];
      if (!Array.isArray(rows)) return fail();
    } catch (error) {
      // Preserve os grupos já lidos na grade. A falta de IDs gera aviso e impede cache.
      if (mode === 'inventory' && balances.size) break;
      throw error;
    }
    for (const id of batch) {
      const matches = rows.filter((r) => Number(r.produto?.id) === id);
      if (matches.length !== 1) continue;
      const row = matches[0];
      const locations = (row.depositos ?? []).filter((d) => Number.isSafeInteger(d.id) && d.id > 0)
        .map((d) => ({ id: d.id, name: 'Depósito ' + d.id, physical: valid(d.saldoFisico), virtual: valid(d.saldoVirtual) }));
      if (new Set(locations.map(d => d.id)).size !== locations.length) continue;
      balances.set(id, { physical: valid(row.saldoFisicoTotal), virtual: valid(row.saldoVirtualTotal),
        asOf: new Date().toISOString(), locations });
    }
  }
  return balances;
}

// A grade compartilha a leitura por catálogo e conta. Reservas e movimentações
// continuam consultando o saldo do depósito vinculado sem usar este cache.
let inventoryCache: { key: string; expires: number; reading: ReturnType<typeof readBlingBalances> } | undefined;

export async function inventoryBalances(ids: number[], catalogAsOf?: string) {
  const key = JSON.stringify([account(), catalogAsOf, ids]);
  if (inventoryCache?.key === key && inventoryCache.expires > Date.now()) return inventoryCache.reading;
  const reading = readBlingBalances(ids, 'inventory');
  inventoryCache = { key, expires: Date.now() + 300_000, reading };
  try {
    const rows = await reading;
    if (rows.size !== ids.length && inventoryCache?.reading === reading) inventoryCache = undefined;
    return rows;
  } catch (error) {
    if (inventoryCache?.reading === reading) inventoryCache = undefined;
    throw error;
  }
}

export async function deposits(products: Product[]) {
  const out = new Map<string, Balance>();
  const tracked = products.filter((p) => p.blingId && p.owner === 'bling' && p.account === account());
  for (let start = 0; start < tracked.length; start += 50) {
    const batch = tracked.slice(start, start + 50);
    const query = new URLSearchParams();
    for (const p of batch) query.append('idsProdutos[]', String(p.blingId));
    const rows = (await get(BASE + '/estoques/saldos?' + query)).data as Reading[];
    if (!Array.isArray(rows)) return fail();
    for (const p of batch) {
      const matches = rows.filter((row) => Number(row.produto?.id) === p.blingId);
      const d = matches.length === 1 ? matches[0].depositos?.filter((d) => Number(d.id) === p.deposit) : undefined;
      if (d?.length === 1)
        out.set(p.sku, {
          physical: valid(d[0].saldoFisico),
          virtual: valid(d[0].saldoVirtual),
          asOf: new Date().toISOString(),
        });
    }
  }
  return out;
}
const valid = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : null);
