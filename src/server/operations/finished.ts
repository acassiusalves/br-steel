import 'server-only';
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
import { account, deposits, verifiedProduct } from '@/server/integrations/finished-bling';
import { createBlingSalesOrderReader } from '@/server/integrations/bling-sales-orders';
import { blingGetWithoutRefresh, sendFinishedEntry } from '@/server/integrations/bling';
import { readFinishedCatalog, invalidateProductStockCache } from './stock';
import { applyMovement, check, productOf, type Evidence } from './finished-ledger';
import { salesReadRepository } from '@/server/persistence/sales';
import { countsAsConsumption, CANCELLED_ORDER_STATUS } from '@/server/persistence/demand-eligibility';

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
  return { admin, manage, canPick: manage && page('/vendas'), canReceive: manage && page('/producao/ops'), page };
}
function redact(e: Movement, admin: boolean) {
  if (admin) return e;
  return { ...e, totalCost: undefined, lines: e.lines.map((l) => ({ ...l, unitCost: undefined })) };
}
export async function overview(ctx: AccessContext, params: URLSearchParams): Promise<Overview> {
  const { page, admin, manage, canPick, canReceive } = rights(ctx);
  const warnings: string[] = [];
  const catalogOnly = params.get('view') === 'catalog';
  if (catalogOnly) requireWebPage(ctx, '/produtos');
  const period = params.has('from') ? dateRangeSchema.parse(Object.fromEntries(params)) : null;
  if (period)
    check(Date.parse(period.to) - Date.parse(period.from) <= 366 * 86400000, 'Consulte até um ano por vez.');
  const [state, items, ops, sheets, orders] = await Promise.all([
    finished.load(!catalogOnly && manage).catch(() => null),
    readFinishedCatalog(admin).catch(() => null),
    page('/producao/ops') ? finished.orders().catch(() => null) : [],
    page('/producao/engenharia') ? finished.sheets().catch(() => null) : [],
    page('/vendas') && period ? salesReadRepository.readOrdersForPeriod(period).catch(() => null) : [],
  ]);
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
    ...(!admin ? { basis: undefined, cost: undefined } : {}),
    ...(!page('/producao/ops') ? { op: undefined, opNumber: undefined } : {}),
    ...(!manage || catalogOnly ? { document: '', proof: undefined, serial: undefined } : {}),
  }));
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
        : (state?.events ?? []).filter((e) => !e.order || canPick).map((e) => redact(e, admin)),
    sales: [...sales].map(([sku, quantity]) => ({ sku, quantity })),
    catalog: items?.catalog ?? [],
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
      piece?.kind === 'final' && Number.isSafeInteger(quantity) && quantity > 0,
      'Kit com componente sem vínculo ou quantidade inválida.',
    );
    parts.set(piece.sku, (parts.get(piece.sku) ?? 0) + quantity);
  }
  return [...parts].sort(([a], [b]) => a.localeCompare(b)).map(([sku, quantity]) => ({ sku, quantity }));
}
async function requirements(state: State, id: string): Promise<Needed[]> {
  const order = (await salesReadRepository.get(id)).data;
  check(
    String(order.id) === id &&
      !('deleted' in order && order.deleted) &&
      order.situacao?.id != null &&
      !CANCELLED_ORDER_STATUS.has(Number(order.situacao.id)) &&
      order.itens?.length,
    'Pedido cancelado, excluído ou sem itens válidos.',
  );
  const rows: Needed[] = [];
  for (const item of order.itens) {
    const p = productOf(state, item.codigo);
    check(
      !p.blingId || !item.produto?.id || p.blingId === Number(item.produto.id),
      'O pedido diverge do ID do produto.',
    );
    check(Number.isSafeInteger(item.quantidade) && item.quantidade > 0, 'Quantidade de venda inválida.');
    if (p.kind === 'final') {
      rows.push({ orderSku: p.sku, sku: p.sku, quantity: item.quantidade });
      continue;
    }
    check(p.blingId && p.account === account(), 'Vínculo do kit indisponível.');
    const kit = await verifiedProduct(p.sku, p.blingId);
    const parts = kitParts(state, kit);
    check(JSON.stringify(parts) === JSON.stringify(p.parts), 'Composição alterada. Revise o kit antes do picking.');
    for (const piece of parts)
      rows.push({ sku: piece.sku, quantity: piece.quantity * item.quantidade, orderSku: p.sku });
  }
  return rows;
}

export async function lookup(ctx: AccessContext, term: string) {
  const r = rights(ctx);
  if (!r.canPick) throw new OperationError('FORBIDDEN', 'Acesso à separação indisponível.', 403);
  requireOperation(ctx, 'vendas:read');
  const code = z.string().trim().min(1).max(60).parse(term);
  let id = code;
  if (!code.startsWith('#') && !process.env.FIRESTORE_EMULATOR_HOST) {
    const matches = await createBlingSalesOrderReader(blingGetWithoutRefresh).findByNumber(code);
    check(matches.length === 1, 'Número ausente ou ambíguo. Tente # seguido do ID interno do pedido.');
    id = String(matches[0].blingId);
  } else id = code.replace(/^#/, '');
  check(/^[1-9]\d{0,18}$/.test(id), 'ID do pedido inválido.');
  return { order: id, needs: await requirements(await finished.load(false), id) };
}

async function evidence(state: State, c: Command): Promise<Evidence> {
  const proof: Evidence = { account: account() };
  if (c.action === 'pick') {
    proof.needs = await requirements(state, c.order);
    const requested = new Map<string, number>();
    for (const row of proof.needs) requested.set(row.sku, (requested.get(row.sku) ?? 0) + row.quantity);
    const tracked = [...requested.keys()].map((sku) => productOf(state, sku)).filter((p) => p.owner === 'bling');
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
      check(JSON.stringify(current) === JSON.stringify(proof.needs), 'O pedido mudou durante a conferência.');
    }
    return proof;
  }
  if (c.action === 'print' || c.action === 'undo') return proof;
  if (c.action === 'configure') {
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
    const destination = await readBalance({ ...p, owner: 'bling', account: account(), deposit: p.transit.deposit });
    check(destination?.physical === 0, 'Concilie o destino no Bling antes de cancelar.');
  }
  if (c.action === 'transfer' && c.owner === 'bling')
    proof.balance = await readBalance({ ...p, deposit: c.deposit, owner: 'bling', account: account() });
  return proof;
}

const input = z.object({ request: z.string().uuid(), version: z.number().int().nonnegative(), command }).strict();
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
  if (c.action === 'send' && !sendEnabled()) throw new OperationError('DISABLED', 'Envio ao ERP desativado.', 403);
  const privileged =
    [
      'send',
      'configure',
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
  if (c.action === 'configure') requireWebPage(ctx, '/produtos');
  const user = ctx.actor.userId;
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([user, c]))
    .digest('hex');
  // Revalida o pedido ao finalizar. Nenhum envio ao ERP acontece dentro da transação.
  const prior = await finished.replay(request, fingerprint);
  if (prior) return { event: redact(prior, r.admin), replayed: true };
  const snapshot = await finished.load(false);
  const verified = await evidence(snapshot, c);
  const result = await finished.write(
    { request, version, user, fingerprint, op: c.action === 'receive' ? c.op : undefined },
    async (state, op) => {
      if (snapshot.version !== version) throw new OperationError('STALE', 'Atualize o estoque.', 409);
      return applyMovement(state, c, request, user, { ...verified, op });
    },
  );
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
      result.event.note = 'Resultado incerto. Confira o lote no Bling antes de conciliar. O envio não será repetido.';
    }
    // O registro do retorno é independente. Falha de persistência nunca repete o POST.
    const response = { ...result.event, id: randomUUID(), at: new Date().toISOString(), ref: request };
    await finished.recordResponse(response).catch(() => {
      result.event.note += ' Resposta não registrada. Guarde o comprovante antes de conciliar.';
    });
  }
  return { ...result, event: redact(result.event, r.admin) };
}
