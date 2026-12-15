import 'server-only';
import type { Pool } from 'pg';
import { saoPauloDay } from '@/lib/iso-week';
import type { SupplySnapshot } from '@/lib/promotion-supply';
import { blingGetWithoutRefresh } from '@/server/integrations/bling';
import { createBlingReader, type BlingReader } from '@/server/integrations/bling-catalog';
import { createPostgresSalesInvoices } from './postgres-sales-invoices';
import { createPromotionCatalogReader, validProductId, type CatalogProduct } from './promotion-supply-catalog';
import { postgresOnlyRepository } from './source';

const DAY_MS = 86_400_000;
const CATALOG_FRESH_MS = DAY_MS;
const INVOICE_FRESH_MS = 3_600_000;
const BALANCE_TTL_MS = 60_000;
const BALANCE_ERROR_TTL_MS = 15_000;
const BALANCE_BATCH_SIZE = 50;

type CatalogRow = {
  sku: string;
  bling_id: string;
  format: string | null;
  active: boolean | null;
  stock_min: string | null;
  has_structure: boolean | null;
  structure_stock_type: string | null;
  queue_synced_at: Date | null;
};

type ReadBalances = NonNullable<BlingReader['queueBalances']>;
type Balance = { stock: number | null; failed: boolean };

function snapshotPeriod(now: number) {
  const today = saoPauloDay(now);
  const midnight = Date.parse(`${today}T00:00:00Z`);
  const dayBefore = (days: number) => new Date(midnight - days * DAY_MS).toISOString().slice(0, 10);
  return { asOf: new Date(now).toISOString(), from: dayBefore(84), to: dayBefore(1) };
}

function unknownSupply(sku: string, issue: string): SupplySnapshot['rows'][number] {
  return { sku, stock: null, minimum: null, sold: null, inProduction: null, issue };
}

function catalogIssue(row: CatalogRow): string | null {
  if (row.active !== true) return 'SKU sem cadastro ativo confirmado no Bling.';
  if (row.format !== 'S' || row.has_structure !== false || row.structure_stock_type) {
    return 'SKU sem confirmação de produto simples e sem estrutura no Bling.';
  }
  if (row.stock_min === null || !Number.isFinite(Number(row.stock_min)) || Number(row.stock_min) < 0) {
    return 'Estoque mínimo do SKU indisponível no Bling.';
  }
  return validProductId(row.bling_id) !== null ? null : 'Identificador do SKU no Bling indisponível.';
}

function cacheBalances(read: ReadBalances, now: () => number) {
  const cache = new Map<number, { balance: Balance; expiresAt: number }>();
  const inFlight = new Map<number, Promise<Balance>>();
  return async (ids: number[]) => {
    const startedAt = now();
    for (const [id, entry] of cache) if (entry.expiresAt <= startedAt) cache.delete(id);
    const missing = ids.filter(id => !cache.has(id) && !inFlight.has(id));
    for (let i = 0; i < missing.length; i += BALANCE_BATCH_SIZE) {
      const batch = missing.slice(i, i + BALANCE_BATCH_SIZE);
      const request = read(batch).catch(() => null);
      for (const id of batch) {
        inFlight.set(id, request.then(result => {
          const saldo = result?.get(id);
          const stock = saldo?.source === 'virtual' && Number.isFinite(saldo.value) ? saldo.value : null;
          const balance = { stock, failed: result === null };
          cache.set(id, { balance, expiresAt: now() + (balance.failed ? BALANCE_ERROR_TTL_MS : BALANCE_TTL_MS) });
          inFlight.delete(id);
          return balance;
        }));
      }
    }
    return new Map(await Promise.all(ids.map(async id => [id, cache.get(id)?.balance ?? await inFlight.get(id)] as const)));
  };
}

async function loadProduction(pool: Pool, skus: string[]) {
  const { rows } = await pool.query<{ sku: string; quantity: number }>(
    `select o.sku, sum(greatest(0, o.quantity - coalesce(l.quantity, 0)))::float8 as quantity
     from brsteel_pcp.production_orders o
     left join lateral (
       select sum(quantity) as quantity from brsteel_pcp.production_order_losses where order_id = o.id
     ) l on true
     where o.sku = any($1::text[]) and o.parent_order_id is null
       and o.kind = 'semanal' and o.origin = 'fila' and o.status = 'produzindo'
       and o.priority <> 'fulfillment' and o.bling_order_id is null
     group by o.sku`, [skus],
  );
  return new Map(rows.map(row => [row.sku, row.quantity]));
}

const POSTGRES_UNAVAILABLE = 'Dados de abastecimento do PostgreSQL indisponíveis.';
const FISCAL_UNAVAILABLE = 'Vendas por NF-e indisponíveis para todo o período.';
const BALANCE_UNAVAILABLE = 'Consulta ao depósito Estoque do Bling indisponível.';
const PRODUCTION_UNAVAILABLE = 'Consulta às ordens de produção indisponível.';

export function createPostgresPromotionSupply(
  pool: Pool,
  readBalances = createBlingReader(blingGetWithoutRefresh).queueBalances,
  now = Date.now,
  getBling = blingGetWithoutRefresh,
) {
  const invoices = createPostgresSalesInvoices(pool);
  const loadBalances = cacheBalances(readBalances, now);
  const revalidateCatalog = createPromotionCatalogReader(getBling, now);

  return {
    async readPromotionSupply(skus: string[], includeProduction: boolean): Promise<SupplySnapshot> {
      const period = snapshotPeriod(now());
      const warnings: string[] = [];
      const unique = [...new Set(skus)];
      if (!unique.length) return { ...period, warnings, rows: [] };

      const outcome = await pool.query<CatalogRow>(
        `select sku, bling_id, format, stock_min, active, has_structure, structure_stock_type, queue_synced_at
         from brsteel_pcp.bling_products where sku = any($1::text[])`, [unique],
      ).catch(() => null);
      if (!outcome) {
        return { ...period, warnings: [POSTGRES_UNAVAILABLE], rows: unique.map(sku => unknownSupply(sku, POSTGRES_UNAVAILABLE)) };
      }

      const products = new Map(outcome.rows.map(row => [row.sku, row]));
      const eligible = new Map<string, CatalogProduct>();
      const issues = new Map<string, string>();
      const checkedAt = now();
      const recheck = [];
      for (const sku of unique) {
        const product = products.get(sku);
        const age = checkedAt - (product?.queue_synced_at?.getTime() ?? -Infinity);
        if (!product || !(age >= 0 && age <= CATALOG_FRESH_MS)) {
          recheck.push({ sku, blingId: validProductId(product?.bling_id) });
          continue;
        }
        const issue = catalogIssue(product);
        if (issue) issues.set(sku, issue);
        else recheck.push({ sku, blingId: Number(product.bling_id), minimum: Number(product.stock_min) });
      }
      recheck.sort((a, b) => Number(a.blingId === null) - Number(b.blingId === null));
      const revalidated = await revalidateCatalog(recheck);
      let deferred = 0;
      for (const [sku, checked] of revalidated) {
        if (checked?.product) eligible.set(sku, checked.product);
        else if (checked) issues.set(sku, checked.issue);
        else {
          deferred++;
          issues.set(sku, 'Cadastro ainda não conferido. A consulta atingiu o limite de verificações no Bling.');
        }
      }
      if (deferred) warnings.push(`Cadastro de ${deferred} SKU(s) ainda não conferido. A consulta atingiu o limite de verificações no Bling.`);
      const links = new Map<number, string[]>();
      for (const [sku, { blingId }] of eligible) links.set(blingId, [...(links.get(blingId) ?? []), sku]);
      for (const linkedSkus of links.values()) {
        if (linkedSkus.length === 1) continue;
        for (const sku of linkedSkus) {
          eligible.delete(sku);
          issues.set(sku, 'Mais de um SKU do recorte aponta para o mesmo cadastro do Bling.');
        }
      }
      if (!eligible.size) return { ...period, warnings, rows: unique.map(sku => unknownSupply(sku, issues.get(sku)!)) };

      const [fiscal, balances, production] = await Promise.all([
        invoices.queueDemand(period.from, period.to).catch(() => null),
        loadBalances([...eligible.values()].map(product => product.blingId)),
        includeProduction ? loadProduction(pool, [...eligible.keys()]).catch(() => null) : null,
      ]);
      const covered = fiscal?.coveredFrom && fiscal.coveredTo && fiscal.coveredFrom <= period.from && fiscal.coveredTo >= period.to;
      const fiscalAt = fiscal?.listedAt?.getTime();
      const fiscalAge = fiscalAt === undefined ? Infinity : now() - fiscalAt;
      // Uma listagem ainda no dia anterior pode ter deixado de fora as últimas vendas daquele dia.
      const fiscalFresh = fiscalAt !== undefined && fiscalAge >= 0 && fiscalAge <= INVOICE_FRESH_MS
        && saoPauloDay(fiscalAt) > period.to;
      const pendingInvoices = fiscal?.pendingInvoices ?? 0;
      if (!fiscal) warnings.push(FISCAL_UNAVAILABLE);
      else {
        if (!covered) warnings.push('A cópia das NF-e não cobre todos os 84 dias da análise.');
        if (!fiscalFresh) warnings.push('A listagem das NF-e está desatualizada para o período analisado.');
        if (fiscal.missingDetails) warnings.push(`NF-e com itens incompletos no período (${fiscal.missingDetails}). Recomendações suspensas até a sincronização.`);
        else if (pendingInvoices) warnings.push(`NF-e aguardando nova conferência (${pendingInvoices}). As vendas incluem os itens já copiados.`);
      }
      const ignoredSkus = new Set(fiscal?.ignored.filter(item => eligible.has(item.sku)).map(item => item.sku));
      if (ignoredSkus.size) warnings.push('Itens de NF-e acima do limite do PCP tornaram inconclusivas as vendas de alguns SKUs.');
      if ([...balances.values()].some(balance => balance?.failed)) warnings.push(BALANCE_UNAVAILABLE);
      if (includeProduction && !production) warnings.push(PRODUCTION_UNAVAILABLE);

      const rows = unique.map(sku => {
        const product = eligible.get(sku);
        if (!product) return unknownSupply(sku, issues.get(sku)!);
        const balance = balances.get(product.blingId);
        const stock = balance?.stock ?? null;
        const confirmedSales = fiscal?.sold.get(sku) ?? 0;
        let salesIssue = null;
        if (!covered || !fiscalFresh) salesIssue = FISCAL_UNAVAILABLE;
        else if (ignoredSkus.has(sku) || !Number.isFinite(confirmedSales) || confirmedSales < 0) salesIssue = 'Vendas por NF-e inconclusivas para este SKU.';
        else if (fiscal?.missingDetails) salesIssue = 'Aguarde a sincronização dos itens das NF-e para calcular a cobertura.';
        const stockIssue = stock === null
          ? balance?.failed ? BALANCE_UNAVAILABLE : 'Saldo virtual ausente no depósito Estoque do Bling.'
          : null;
        return {
          sku, stock, minimum: product.minimum, sold: salesIssue ? null : confirmedSales,
          inProduction: production ? production.get(sku) ?? 0 : null,
          issue: stockIssue ?? salesIssue ?? (includeProduction && !production ? PRODUCTION_UNAVAILABLE : null),
        };
      });
      return { ...period, warnings, rows, ...(fiscal ? { pendingInvoices } : {}) };
    },
  };
}

const repository = postgresOnlyRepository(createPostgresPromotionSupply);

export async function readPromotionSupply(skus: string[], includeProduction: boolean): Promise<SupplySnapshot> {
  try {
    return await repository.readPromotionSupply(skus, includeProduction);
  } catch {
    return {
      ...snapshotPeriod(Date.now()), warnings: [POSTGRES_UNAVAILABLE],
      rows: [...new Set(skus)].map(sku => unknownSupply(sku, POSTGRES_UNAVAILABLE)),
    };
  }
}
