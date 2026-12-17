import 'server-only';
import { localSupplies } from './engineering-materials';
import { classifications, type ItemClass } from '@/lib/finished/classification';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AccessContext } from '@/server/access/types';
import { canAccessPage } from '@/server/access/policy';
import { OperationError, dateRangeSchema, requireWebPage, requireOperation } from './common';
import { requireCoreWritesEnabled } from './maintenance';
import { finished } from '@/server/persistence/finished';
import {
  command,
  onHand,
  type State,
  type Overview,
  type Movement,
  type Needed,
  type Command,
  type Product,
} from '@/lib/finished/model';
import { eligibleForInventory } from '@/lib/finished/inventory';
import { account, deposits, inventoryBalances, verifiedProduct } from '@/server/integrations/finished-bling';
import { createBlingSalesOrderReader } from '@/server/integrations/bling-sales-orders';
import { blingGetWithoutRefresh, sendFinishedEntry } from '@/server/integrations/bling';
import { readFinishedCatalog, invalidateProductStockCache } from './stock';
import { applyMovement, check, productOf, type Evidence } from './finished-ledger';
import { salesReadRepository } from '@/server/persistence/sales';
import { notifyOrderUpdates } from './order-updates';
import { orderIndex, orderProgress, resolveLine } from '@/lib/finished/orders';
import { cancelled, digest, saleRevision, fulfillment, workflowState } from './orders';
import { countsAsConsumption } from '@/server/persistence/demand-eligibility';

function sendEnabled() {
  return (
    !!process.env.BRSTEEL_BLING_ACCOUNT_ID &&
    process.env.BRSTEEL_FINISHED_ENTRY === 'enabled' &&
    !process.env.FIRESTORE_EMULATOR_HOST
  );
}
function rights(ctx: AccessContext) {
  requireWebPage(ctx, '/estoque');
  requireOperation(ctx, 'estoque:read');
  const page = (path: string) =>
    canAccessPage(
      { role: ctx.actor.role, active: ctx.active, mustChangePassword: ctx.mustChangePassword },
      ctx,
      path,
    );
  const admin = ctx.actor.role === 'Administrador';
  const manage = admin || ctx.actor.role === 'Operador';
  return {
    admin,
    manage,
    canPick: manage && page('/vendas'),
    canReceive: manage && page('/producao/ops'),
    page,
  };
}
function redact(e: Movement, admin: boolean) {
  const safe = { ...e, orderEvent: undefined, saleRevision: undefined, classification: undefined };
  if (admin) return safe;
  return { ...safe, totalCost: undefined, lines: e.lines.map((l) => ({ ...l, unitCost: undefined, lineCents: undefined })) };
}
export async function overview(ctx: AccessContext, params: URLSearchParams): Promise<Overview> {
  const { page, admin, manage, canPick, canReceive } = rights(ctx);
  const warnings: string[] = [];
  const catalogOnly = params.get('view') === 'catalog';
  if (catalogOnly) requireWebPage(ctx, '/produtos');
  const period = params.has('from') ? dateRangeSchema.parse(Object.fromEntries(params)) : null;
  if (period)
    check(Date.parse(period.to) - Date.parse(period.from) <= 366 * 86400000, 'Consulte até um ano por vez.');
  const includeLocalSupplies = catalogOnly || params.get('view') === 'inventory';
  const [state, items, ops, sheets, orders, supplies] = await Promise.all([
    finished.load(!catalogOnly && manage).catch(() => null),
    readFinishedCatalog(admin).catch(() => null),
    page('/producao/ops') ? finished.orders().catch(() => null) : [],
    page('/producao/engenharia') ? finished.sheets().catch(() => null) : [],
    page('/vendas') && period ? salesReadRepository.readOrdersForPeriod(period).catch(() => null) : [],
    includeLocalSupplies ? localSupplies().catch(() => null) : [],
  ]);
  if (!supplies) warnings.push('Não foi possível conferir os insumos locais. A classificação automática está suspensa.');
  if (!state) warnings.push('Lotes indisponíveis. Confira a conexão e a migração operacional.');
  if (!items) warnings.push('Catálogo do Bling indisponível.');
  if (!ops || !sheets) warnings.push('Dados do PCP indisponíveis.');
  if (!orders) warnings.push('Vendas indisponíveis.');
  warnings.push(...(items?.warnings ?? []));
  const sales = new Map<string, number>();
  for (const o of orders ?? [])
    if (countsAsConsumption(o) && !('deleted' in o && o.deleted)) {
      for (const i of o.itens ?? [])
        if (i.codigo && Number.isFinite(i.quantidade) && i.quantidade > 0)
          sales.set(i.codigo, (sales.get(i.codigo) ?? 0) + i.quantidade);
    }
  const balances = await deposits(state?.products ?? []).catch(() => null);
  if (!balances) warnings.push('Saldos dos depósitos indisponíveis.');
  const lots = (state?.lots ?? []).map((l) => ({
    ...l,
    ...(!admin ? { basis: undefined, cost: undefined, lotCents: undefined, costing: undefined } : {}),
    ...(!page('/producao/ops') ? { op: undefined, opNumber: undefined } : {}),
    ...(!manage || catalogOnly ? { document: '', proof: undefined, serial: undefined } : {}),
  }));
  const tags = classifications(state?.events ?? [], account());
  const supplyCodes = new Set(supplies?.map(s => s.codigo?.trim()).filter(Boolean));
  const registered = new Map(state?.products.map(p => [p.sku, p]));
  const linked = new Map(state?.products.filter(p => p.blingId).map(p => [p.blingId, p.sku]));
  const catalog: Overview['catalog'] = (items?.catalog ?? []).map(item => {
    const p = registered.get(item.sku);
    const savedClassification = tags.get(item);
    const conflict = item.conflict || item.ambiguous || item.unkeyed || !item.sku.trim() ||
      !Number.isSafeInteger(item.id) || item.id <= 0 || (p?.blingId && p.blingId !== item.id) ||
      (linked.has(item.id) && linked.get(item.id) !== item.sku) ||
      (savedClassification !== 'supply' && (tags.supplies.has(item.sku) || tags.byId(item.id)?.value === 'supply')) ||
      (savedClassification !== 'semi' && (tags.semiBySku.has(item.sku) || tags.byId(item.id)?.value === 'semi')) ||
      (savedClassification === 'semi' && item.format !== 'S') ||
      (p?.semiAccount && (p.semiAccount !== account() || savedClassification !== 'semi'));
    // A marcação gravada é independente da categoria exibida. O padrão automático
    // não grava eventos nem tira o item da próxima importação de tags.
    if (conflict || !state || (!supplies && !p && savedClassification === 'unknown')) {
      return { ...item, classification: 'unknown' as const, excludedFromInventory: true };
    }
    const fallback: ItemClass = supplyCodes.has(item.sku) ? 'supply' : item.active ? 'product' : 'unknown';
    const classification = p ? (p.semiAccount ? 'semi' as const : 'product' as const) : savedClassification === 'unknown' ? fallback : savedClassification;
    return { ...item, classification, savedClassification };
  });
  if (params.get('view') === 'inventory' && state) {
    const pending = catalog.filter(item => eligibleForInventory(item) && !registered.has(item.sku) &&
      !linked.has(item.id) && !item.locations);
    if (pending.length) {
      const rows = await inventoryBalances(pending.map(item => item.id), items?.catalogAsOf).catch(() => null);
      if (!rows || pending.some(item => !rows.get(item.id)?.locations.length))
        warnings.push('Saldos por depósito incompletos. O filtro pode omitir itens sem leitura.');
      for (const item of pending) {
        const row = rows?.get(item.id);
        if (!row) continue;
        item.locations = row.locations;
        if (item.physical == null && row.physical != null) {
          item.physical = row.physical;
          item.physicalAsOf = row.asOf;
        }
        if (item.virtual == null && row.virtual != null) {
          item.virtual = row.virtual;
          item.asOf = row.asOf;
        }
      }
    }
  }
  return {
    canSend: admin && sendEnabled(),
    admin,
    manage,
    canPick,
    canReceive,
    products: state?.products ?? [],
    lots,
    ledger: !!state,
    version: state?.version ?? 0,
    events:
      catalogOnly || !manage
        ? []
        : (state?.events ?? [])
            .filter((e) => (!e.order && !e.orderEvent) || canPick)
            .map((e) => redact(e, admin)),
    sales: [...sales].map(([sku, quantity]) => ({ sku, quantity })),
    catalog,
    ops: ops ?? [],
    sheets: sheets ?? [],
    warnings,
    balances: [...(balances ?? [])].map(([sku, balance]) => ({ sku, balance })),
  };
}

function kitParts(state: State, kit: Awaited<ReturnType<typeof verifiedProduct>>) {
  check(kit.kind === 'virtual' && kit.components.length, 'Composição do kit indisponível.');
  const parts = new Map<string, number>();
  for (const component of kit.components) {
    const piece = state.products.find((r) => r.blingId === Number(component.produto?.id));
    const quantity = Number(component.quantidade);
    check(
      piece?.kind === 'final' && !piece.semiAccount && Number.isSafeInteger(quantity) && quantity > 0,
      'Kit com componente sem vínculo ou quantidade inválida.',
    );
    parts.set(piece.sku, (parts.get(piece.sku) ?? 0) + quantity);
  }
  return [...parts].sort(([a], [b]) => a.localeCompare(b)).map(([sku, quantity]) => ({ sku, quantity }));
}
async function requirements(state: State, id: string) {
  const order = (await salesReadRepository.get(id)).data;
  check(
    String(order.id) === id && !cancelled(order) && order.itens?.length,
    'Pedido cancelado, excluído ou sem itens válidos.',
  );
  check(!fulfillment(order), 'Pedido já enviado, finalizado ou a cargo do marketplace.');
  const index = orderIndex(state, account());
  check(!orderProgress(index, id).picked, 'Pedido já conferido.');
  const { gate } = workflowState(index, order);
  check(!gate, gate || 'Revise as etapas em Pedidos.');
  const needs: Needed[] = [];
  for (const item of order.itens) {
    const line = resolveLine(order, item, index);
    check(!line.error, (line.sku || 'Item ' + line.id) + ' · ' + line.error + ' Confira em Pedidos.');
    const p = index.products.get(line.sku);
    if (p?.kind === 'virtual') {
      check(
        p.blingId && p.account === account() && (!item.produto?.id || p.blingId === Number(item.produto.id)),
        'Vínculo do kit indisponível.',
      );
      const kit = await verifiedProduct(p.sku, p.blingId);
      const parts = kitParts(state, kit);
      check(
        JSON.stringify(parts) === JSON.stringify(p.parts),
        'Composição alterada. Revise o kit antes do picking.',
      );
    }
    needs.push(...line.needs);
  }
  const sale = saleRevision(order);
  return { needs, saleRevision: sale, revision: digest([sale, needs]) };
}

export async function lookup(ctx: AccessContext, term: string) {
  const r = rights(ctx);
  if (!r.canPick) throw new OperationError('FORBIDDEN', 'Acesso à separação indisponível.', 403);
  requireOperation(ctx, 'vendas:read');
  const code = z
    .string()
    .trim()
    .min(1)
    .max(60)
    .parse(term)
    .replace(/^BRP-(\d+)$/i, '#$1');
  let id = code;
  if (!code.startsWith('#') && !process.env.FIRESTORE_EMULATOR_HOST) {
    const matches = await createBlingSalesOrderReader(blingGetWithoutRefresh).findByNumber(code);
    check(matches.length === 1, 'Número ausente ou ambíguo. Tente # seguido do ID interno do pedido.');
    id = String(matches[0].blingId);
  } else id = code.replace(/^#/, '');
  check(/^[1-9]\d{0,18}$/.test(id), 'ID do pedido inválido.');
  return { order: id, ...(await requirements(await finished.load(), id)) };
}

async function evidence(state: State, c: Command): Promise<Evidence> {
  const proof: Evidence = { account: account() };
  if (c.action === 'classify') {
    const { catalog } = await readFinishedCatalog(true);
    const rows = new Map(catalog.map((item) => [item.id, item]));
    const localCodes = c.value === 'semi' ? new Set((await localSupplies()).map(s => s.codigo?.trim())) : null;
    for (const { id, sku } of c.items) {
      const row = rows.get(id);
      check(row && row.sku === sku && !row.ambiguous && !row.conflict && !row.unkeyed,
        'Confira o ID e o SKU de cada item. Códigos ausentes, alterados ou repetidos exigem revisão.');
      if (c.value === 'semi') {
        check(row.active && row.format === 'S' && sku.length <= 100,
          'Selecione apenas itens simples ativos com SKU de até 100 caracteres.');
        check(!localCodes?.has(sku), 'O SKU já possui controle de insumo. Revise o cadastro antes de classificar.');
      }
    }
    return proof;
  }
  if (c.action === 'pick') {
    const expected = await requirements(state, c.order);
    const legacy = c.revision === undefined && expected.needs.every((n) => !n.lineId);
    check(
      legacy || c.revision === expected.revision,
      'O pedido ou o vínculo mudou. Abra o pedido novamente.',
    );
    proof.needs = expected.needs;
    proof.saleRevision = expected.saleRevision;
    const requested = new Map<string, number>();
    for (const row of proof.needs) requested.set(row.sku, (requested.get(row.sku) ?? 0) + row.quantity);
    const tracked = [...requested.keys()]
      .map((sku) => productOf(state, sku))
      .filter((p) => p.owner === 'bling');
    const balances = await deposits(tracked);
    for (const p of tracked) {
      check(p.blingId && p.account === account(), 'Conta ou vínculo divergente.');
      const info = await verifiedProduct(p.sku, p.blingId);
      check(info.kind === 'final', 'Revise a estrutura do produto antes do picking.');
      const physical = balances.get(p.sku)?.physical;
      const available = onHand(state.lots, p.sku);
      // A venda pode já ter sido baixada pelo ERP ou ainda estar em trânsito.
      check(
        physical != null &&
          physical >= 0 &&
          (physical === available || physical === available - requested.get(p.sku)!),
        'Concilie o físico do depósito com os lotes e a baixa desta venda no Bling.',
      );
    }
    if (tracked.length) {
      const current = await requirements(state, c.order);
      check(current.revision === expected.revision, 'O pedido mudou durante a conferência.');
    }
    return proof;
  }
  if (c.action === 'print' || c.action === 'undo') return proof;
  if (c.action === 'configure') {
    if (c.blingId && c.owner === 'local' && classifications(state.events, proof.account).semiBySku.get(c.sku) === c.blingId) {
      const { catalog } = await readFinishedCatalog(true);
      const item = catalog.find(p => p.id === c.blingId && p.sku === c.sku);
      check(item?.active && !item.ambiguous && !item.conflict && item.format === 'S', 'Confira o semiacabado.');
      return { ...proof, item, kind: 'final' };
    }
    if (c.blingId) {
      const kit = await verifiedProduct(c.sku, c.blingId);
      Object.assign(proof, kit);
      if (c.kind === 'virtual') proof.parts = kitParts(state, kit);
    }
    check(c.kind !== 'virtual' || c.owner === 'bling', 'Kit virtual exige vínculo Bling.');
    return proof;
  }
  const sku = 'sku' in c ? c.sku : state.lots.find((l) => l.code === c.lot)?.sku;
  check(sku, 'Lote desconhecido.');
  const p = productOf(state, sku);
  async function readBalance(target: Product) {
    check(target.blingId && target.account === account(), 'Conta ou ID Bling inválido.');
    const info = await verifiedProduct(target.sku, target.blingId);
    check(info.kind === 'final', 'A estrutura do produto mudou.');
    proof.item = info.item;
    proof.kind = info.kind;
    proof.cost = info.item.cost;
    return (await deposits([target])).get(sku!);
  }
  if (p.owner === 'bling') {
    proof.balance = await readBalance(p);
    if (c.action === 'cancelTransfer' && p.transit?.owner === 'bling') {
      const target = (await deposits([{ ...p, deposit: p.transit.deposit }])).get(sku);
      check(target?.physical === 0, 'Confirme que o destino está vazio antes de cancelar.');
    }
    if (c.action === 'transfer')
      check(proof.balance?.physical === 0, 'Concilie a saída do depósito de origem no Bling primeiro.');
  }
  if (c.action === 'cancelTransfer' && p.owner === 'local' && p.transit?.owner === 'bling') {
    const destination = await readBalance({
      ...p,
      owner: 'bling',
      account: account(),
      deposit: p.transit.deposit,
    });
    check(destination?.physical === 0, 'Concilie o destino no Bling antes de cancelar.');
  }
  if (c.action === 'transfer' && c.owner === 'bling')
    proof.balance = await readBalance({ ...p, deposit: c.deposit, owner: 'bling', account: account() });
  return proof;
}

const input = z
  .object({ request: z.string().uuid(), version: z.number().int().nonnegative(), command })
  .strict();
export async function move(ctx: AccessContext, raw: unknown) {
  const r = rights(ctx);
  if (!r.manage) throw new OperationError('FORBIDDEN', 'Sem permissão para movimentar estoque.', 403);
  await requireCoreWritesEnabled();
  const { request, version, command: c } = input.parse(raw);
  const commercial = ['pick', 'undo', 'return'].includes(c.action);
  if (commercial) {
    requireWebPage(ctx, '/vendas');
    requireOperation(ctx, 'vendas:read');
  }
  if (c.action === 'send' && !sendEnabled())
    throw new OperationError('DISABLED', 'Envio ao ERP desativado.', 403);
  const privileged =
    [
      'send',
      'configure',
      'classify',
      'resolve',
      'startTransfer',
      'cancelTransfer',
      'transfer',
      'count',
      'undo',
      'return',
    ].includes(c.action) ||
    (c.action === 'receive' && (c.cost !== undefined || c.origin !== 'production'));
  if ((privileged && !r.admin) || (c.action === 'receive' && c.origin === 'production' && !r.canReceive))
    throw new OperationError('FORBIDDEN', 'Operação restrita à gestão autorizada.', 403);
  if (c.action === 'configure' || c.action === 'classify') requireWebPage(ctx, '/produtos');
  const user = ctx.actor.userId;
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([user, c]))
    .digest('hex');
  // Revalida o pedido ao finalizar. Nenhum envio ao ERP acontece dentro da transação.
  const prior = await finished.replay(request, fingerprint);
  if (prior) return { event: redact(prior, r.admin), replayed: true };
  const snapshot = await finished.load(c.action === 'pick');
  const verified = await evidence(snapshot, c);
  const result = await finished.write(
    { request, version, user, fingerprint, op: c.action === 'receive' ? c.op : undefined },
    async (state, op) => {
      if (snapshot.version !== version) throw new OperationError('STALE', 'Atualize o estoque.', 409);
      return applyMovement(state, c, request, user, { ...verified, op });
    },
  );
  if (!result.replayed) notifyOrderUpdates();
  if (c.action === 'send' && !result.replayed) {
    const lot = snapshot.lots.find((l) => l.code === c.lot)!;
    try {
      const proofId = await sendFinishedEntry({
        account: lot.account,
        product: lot.blingId!,
        deposit: lot.deposit,
        quantity: lot.quantity,
        code: lot.code,
        cost: lot.cost,
      });
      result.event.note = 'Lançamento ' + proofId + ' recebido. Concilie o saldo antes de ativar o lote.';
      await invalidateProductStockCache().catch(() => undefined);
    } catch {
      result.event.note =
        'Resultado incerto. Confira o lote no Bling antes de conciliar. O envio não será repetido.';
    }
    // O registro do retorno é independente. Falha de persistência nunca repete o POST.
    const response = { ...result.event, id: randomUUID(), at: new Date().toISOString(), ref: request };
    await finished.recordResponse(response).catch(() => {
      result.event.note += ' Resposta não registrada. Guarde o comprovante antes de conciliar.';
    });
  }
  return { ...result, event: redact(result.event, r.admin) };
}
