import 'server-only';
import { blingGetWithoutRefresh } from '@/server/integrations/bling';

const PRODUCTS = 'https://api.bling.com.br/Api/v3/produtos';
const MAX_REVALIDATIONS = 24;
const MAX_CONCURRENT_GETS = 4;
const MAX_LIST_PAGES = 2;
const PAGE_SIZE = 100;
const MAX_CACHE_SIZE = 500;
const CATALOG_TTL_MS = 10 * 60_000;
const CATALOG_RETRY_MS = 60_000;

export type CatalogProduct = { blingId: number; minimum: number };
type Validation = { product: CatalogProduct; issue?: never } | { product?: never; issue: string };
type CheckedProduct = { validation: Validation; expiresAt: number };
type CatalogInput = { sku: string; blingId: number | null; minimum?: number };
type ProductListItem = {
  id?: unknown; codigo?: string; tipo?: string; situacao?: string; formato?: string; precoCusto?: unknown;
};
type ProductDetail = ProductListItem & {
  tipo?: string; situacao?: string; formato?: string; estoque?: { minimo?: unknown } | null;
  estrutura?: { tipoEstoque?: string; componentes?: unknown[] } | null;
};

export function validProductId(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function findProducts(get: typeof blingGetWithoutRefresh, skus: string[]) {
  const matched = new Map(skus.map(sku => [sku, new Map<number, ProductListItem | null>()]));
  for (let page = 1; page <= MAX_LIST_PAGES; page++) {
    const query = new URLSearchParams({ criterio: '5', limite: String(PAGE_SIZE), pagina: String(page) });
    for (const sku of skus) query.append('codigos[]', sku);
    const { data } = await get(`${PRODUCTS}?${query}`);
    if (!Array.isArray(data)) throw new Error('Listagem do Bling indisponível.');
    for (const item of data as ProductListItem[]) {
      if (typeof item?.codigo !== 'string') continue;
      const candidates = matched.get(item.codigo);
      if (!candidates) continue;
      const id = validProductId(item.id);
      if (id === null) throw new Error('Cadastro do Bling sem identificador.');
      candidates.set(id, candidates.has(id) ? null : item);
    }
    if (data.length < PAGE_SIZE) return matched;
  }
  throw new Error('Listagem do Bling sem cobertura para todos os SKUs.');
}

export function eligibleProductCost(product: ProductListItem | null) {
  if (product?.tipo !== 'P' || product.situacao !== 'A' || (product.formato !== 'S' && product.formato !== 'E')) return undefined;
  const raw = product.precoCusto;
  const value = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 99_999_999) return undefined;
  const cents = Math.round(value * 100);
  return cents > 0 ? cents / 100 : undefined;
}

/** Usa o custo do próprio SKU, inclusive em kits, sem somar ou inferir custos dos componentes. */
export async function readPromotionProductCosts(skus: string[], get = blingGetWithoutRefresh) {
  const costs = new Map<string, number>();
  const unique = [...new Set(skus)];
  for (let offset = 0; offset < unique.length; offset += MAX_REVALIDATIONS) {
    const matches = await findProducts(get, unique.slice(offset, offset + MAX_REVALIDATIONS));
    for (const [sku, candidates] of matches) {
      if (candidates.size !== 1) continue;
      const [product] = candidates.values();
      const cost = eligibleProductCost(product);
      if (cost !== undefined) costs.set(sku, cost);
    }
  }
  return costs;
}

function validateDetail(detail: ProductDetail | null | undefined, sku: string, id: number): Validation {
  if (!detail || detail.codigo !== sku || validProductId(detail.id) !== id) return { issue: 'SKU exato sem cadastro confirmado no Bling.' };
  if (detail.situacao !== 'A') return { issue: 'SKU sem cadastro ativo confirmado no Bling.' };
  const { estrutura } = detail;
  if (detail.tipo !== 'P' || detail.formato !== 'S' || estrutura?.tipoEstoque
    || (estrutura?.componentes != null && (!Array.isArray(estrutura.componentes) || estrutura.componentes.length > 0))) {
    return { issue: 'SKU sem confirmação de produto simples e sem estrutura no Bling.' };
  }
  const value = detail.estoque?.minimo;
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return { issue: 'Estoque mínimo do SKU indisponível no Bling.' };
  const minimum = Number(value);
  if (!Number.isFinite(minimum) || minimum < 0) return { issue: 'Estoque mínimo do SKU indisponível no Bling.' };
  return { product: { blingId: id, minimum } };
}

export function createPromotionCatalogReader(get: typeof blingGetWithoutRefresh, now: () => number) {
  const cache = new Map<string, CheckedProduct>();
  const inFlight = new Map<string, Promise<Validation>>();
  const getLanes = Array.from({ length: MAX_CONCURRENT_GETS }, () => Promise.resolve());
  let nextLane = 0;

  const limitedGet: typeof get = url => {
    const lane = nextLane++ % MAX_CONCURRENT_GETS;
    const request = getLanes[lane].then(() => get(url));
    getLanes[lane] = request.then(() => undefined, () => undefined);
    return request;
  };
  const keyOf = ({ sku, blingId, minimum }: CatalogInput) => JSON.stringify([sku, blingId, minimum]);

  return async (input: CatalogInput[]) => {
    const startedAt = now();
    for (const [key, entry] of cache) if (entry.expiresAt <= startedAt) cache.delete(key);
    const pending = input.filter(entry => !cache.has(keyOf(entry)) && !inFlight.has(keyOf(entry)))
      .slice(0, MAX_REVALIDATIONS - inFlight.size);
    // O catálogo local é indexado pelo SKU e não guarda evidência de duplicidades no Bling.
    const idLookup = pending.length ? findProducts(limitedGet, pending.map(p => p.sku)).catch(() => null) : Promise.resolve(null);

    async function verify({ sku, blingId, minimum }: CatalogInput): Promise<Validation> {
      const candidates = (await idLookup)?.get(sku);
      if (!candidates) return { issue: 'Cadastro do SKU indisponível para conferência no Bling.' };
      if (candidates.size > 1) return { issue: 'Mais de um cadastro usa o código exato deste SKU no Bling.' };
      const [id] = candidates.keys();
      if (!id || (blingId !== null && blingId !== id)) return { issue: 'SKU exato sem cadastro confirmado no Bling.' };
      if (minimum !== undefined) return { product: { blingId: id, minimum } };
      const { data } = await limitedGet(`${PRODUCTS}/${id}`);
      return validateDetail(data as ProductDetail | undefined, sku, id);
    }

    for (const entry of pending) {
      const key = keyOf(entry);
      const request = verify(entry)
        .catch((): Validation => ({ issue: 'Cadastro do SKU indisponível para conferência no Bling.' }))
        .then(validation => {
          if (cache.size >= MAX_CACHE_SIZE) cache.delete(cache.keys().next().value!);
          cache.set(key, { validation, expiresAt: now() + (validation.product ? CATALOG_TTL_MS : CATALOG_RETRY_MS) });
          inFlight.delete(key);
          return validation;
        });
      inFlight.set(key, request);
    }

    return new Map(await Promise.all(input.map(async entry => {
      const key = keyOf(entry);
      return [entry.sku, cache.get(key)?.validation ?? await inFlight.get(key)] as const;
    })));
  };
}
