import 'server-only';
import { account } from '@/server/integrations/finished-bling';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canAccessPage } from '@/server/access/policy';
import type { AccessContext } from '@/server/access/types';
import { productionOrderRepository } from '@/server/persistence/pcp-orders';
import { finished } from '@/server/persistence/finished';
import { salesReadRepository } from '@/server/persistence/sales';
import { CANCELLED_ORDER_STATUS } from '@/server/persistence/demand-eligibility';
import {
  loadActiveBrSteelSkuAssociations,
  loadActiveBrSteelKitAssociations,
} from '@/services/brsteel-product-associations';
import type { SaleOrder } from '@/types/sale-order';
import type { Movement, State } from '@/lib/finished/model';
import {
  orderIndex,
  orderKey,
  orderProgress,
  resolveLine,
  type Binding,
  type OrderRow,
  type OrderIndex,
  type Part,
  type OrdersData,
} from '@/lib/finished/orders';
import { check } from './finished-ledger';
import { requireWebPage, requireOperation, dateRangeSchema, OperationError } from './common';
import { requireCoreWritesEnabled } from './maintenance';

export const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const id = z.string().regex(/^[1-9]\d{0,18}$/);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const target = z.object({ id, revision }).strict();
const changes = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('parcel'),
      orders: z.array(target).min(1).max(20),
      code: z
        .string()
        .trim()
        .toUpperCase()
        .max(64)
        .regex(/^(?:[A-Z0-9._/-]{5,64})?$/),
    })
    .strict(),
  z
    .object({
      action: z.literal('flow'),
      flow: z
        .object({
          steps: z.array(z.string().trim().min(1).max(45)).max(8),
          hold: z.array(z.string().trim().min(1).max(90)).max(40),
          sheet: z.boolean(),
          separate: z.boolean(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('bind'),
      order: target,
      line: id,
      scope: z.enum(['store', 'line']),
      parts: z
        .array(
          z
            .object({ sku: z.string().trim().min(1).max(150), quantity: z.number().int().min(1).max(10000) })
            .strict(),
        )
        .max(50),
    })
    .strict(),
  z
    .object({
      action: z.literal('stage'),
      orders: z.array(target).min(1).max(50),
      step: z.enum(['separate', 'reset', 'release', 'sheet', 'checkpoint']),
    })
    .strict(),
]);
const input = z
  .object({ request: z.string().uuid(), version: z.number().int().nonnegative(), change: changes })
  .strict();
function access(ctx: AccessContext) {
  requireWebPage(ctx, '/vendas');
  requireOperation(ctx, 'vendas:read');
  const page = (p: string) =>
    canAccessPage(
      { role: ctx.actor.role, active: ctx.active, mustChangePassword: ctx.mustChangePassword },
      ctx,
      p,
    );
  const canPick = page('/estoque') && ['Administrador', 'Operador'].includes(ctx.actor.role);
  if (canPick) requireOperation(ctx, 'estoque:read');
  return {
    canPick,
    manage: canPick && ctx.actor.role === 'Administrador' && page('/produtos'),
    canPlan: canPick && page('/producao'),
    canCreateOP:
      canPick && page('/producao') && page('/producao/ops') && ctx.capabilities.includes('producao:write'),
  };
}
export function cancelled(o: SaleOrder) {
  return (
    !!('deleted' in o && o.deleted) ||
    o.situacao?.id == null ||
    CANCELLED_ORDER_STATUS.has(Number(o.situacao.id)) ||
    /cancelad|exclu[ií]d/i.test(o.situacao?.nome || '')
  );
}
// Somente situações explícitas. A existência de uma nota ou de rastreio não comprova despacho.
export function fulfillment(o: SaleOrder): OrderRow['fulfillment'] {
  const status = o.situacao?.nome?.trim().toLowerCase();
  if (['em trânsito', 'em transito', 'despachado', 'enviado', 'saiu para entrega'].includes(status))
    return 'Em trânsito';
  if (['entregue', 'finalizado'].includes(status)) return 'Finalizado';
  if (status === 'a cargo do marketplace') return 'A cargo do marketplace';
}
export const saleRevision = (o: SaleOrder) =>
  digest([
    o.id,
    o.numero,
    o.numeroLoja,
    o.loja?.id,
    o.situacao?.id,
    o.notaFiscal?.id,
    o.notaFiscal?.numero,
    o.melhorEnvioId,
    fulfillment(o),
    o.situacao?.nome,
    o.packId,
    o.shipmentId,
    o.transporte?.volumes?.map((v) => v.codigoRastreamento),
    cancelled(o),
    (o.itens ?? []).map((i) => [i.id, i.codigo, i.produto?.id, i.quantidade, i.descricao]),
  ]);
function sheetProof(index: OrderIndex, o: SaleOrder) {
  return digest([saleRevision(o), o.itens?.map((i) => resolveLine(o, i, index).needs)]);
}
export function workflowState(index: OrderIndex, o: SaleOrder) {
  const id = String(o.id),
    progress = orderProgress(index, id),
    flow = index.flow;
  const held = flow.hold.some((v) => v.toLocaleLowerCase() === o.situacao?.nome?.trim().toLocaleLowerCase());
  const done = new Set<string>();
  let printed = false;
  const proof = sheetProof(index, o);
  for (const e of index.history.get(id) ?? []) {
    const effect = e.orderEvent;
    if (
      e.action === 'undo' ||
      (effect && ('binding' in effect || ('step' in effect && effect.step === 'reset')))
    )
      break;
    if (effect && 'step' in effect && effect.step === 'sheet' && effect.proofs?.[id] === proof)
      printed = true;
    if (effect && 'checkpoint' in effect && effect.flowId === index.flowId && effect.revisions[id] === proof)
      done.add(effect.checkpoint);
  }
  const nextStep = flow.steps.find((s) => !done.has(s));
  const gate = held
    ? 'Situação retida pelo fluxo de pedidos.'
    : flow.separate && !progress.separating
      ? 'Inicie a separação em Pedidos.'
      : nextStep
        ? 'Pendência em Pedidos · ' + nextStep
        : flow.sheet && !printed
          ? 'Gere o documento de separação em Pedidos.'
          : undefined;
  return { nextStep, gate, held, printed };
}
function projection(
  o: SaleOrder,
  index: OrderIndex,
  canPick: boolean,
  suggestions: Map<string, Part[]>,
): OrderRow {
  const key = String(o.id);
  const progress = orderProgress(index, key);
  const pick = progress.picked
    ? index.history.get(key)?.find((e) => e.action === 'pick' && !index.undone.has(e.id))
    : undefined;
  const changed = !!pick?.saleRevision && pick.saleRevision !== saleRevision(o);
  const lines = (o.itens ?? []).map((i) => {
    const row = resolveLine(o, i, index);
    if (!canPick)
      return { ...row, needs: [], error: undefined, direct: undefined, binding: undefined, editable: false };
    if (pick) {
      const needs = pick.lines
        .filter((a) => (a.lineId === row.id || (!i.id && !a.lineId)) && a.orderSku === row.sku)
        .map((a) => ({ sku: a.sku, quantity: a.quantity, orderSku: row.sku, kit: a.kit, lineId: row.id }));
      return {
        ...row,
        needs,
        error: needs.length ? undefined : 'Veja os lotes na conferência original.',
        binding: undefined,
        editable: false,
      };
    }
    if (row.binding)
      row.binding = { scope: row.binding.scope, source: row.binding.source, parts: row.binding.parts };
    if (row.error && row.editable && row.sku) row.suggestions = suggestions.get(row.sku);

    return row;
  });
  const { nextStep, gate, held, printed } = workflowState(index, o);
  const problem = lines.find((l) => l.error);
  const nf = o.notaFiscal;
  let invoiceUrl: string | undefined;
  try {
    const url = new URL(nf?.linkPDF || nf?.linkDanfe || '');
    if (url.protocol === 'https:' && !url.username && !url.password) invoiceUrl = url.href;
  } catch {}
  return {
    id: key,
    number: String(o.numero ?? o.id),
    reference: o.numeroLoja || '',
    customer: o.contato?.nome || '',
    date: o.data,
    store: o.loja?.nome || 'Venda direta',
    status: o.situacao?.nome || 'Sem situação',
    total: o.total ?? 0,
    invoice: String(nf?.numero || nf?.id || ''),
    invoiceUrl,
    uf: o.transporte?.etiqueta?.uf || '',
    city: o.transporte?.etiqueta?.municipio || '',
    nextStep,
    gate,
    pack: index.parcels.get(key)?.parcel || o.packId || o.shipmentId,
    manualPack: !!index.parcels.get(key)?.parcel,
    sample: !!process.env.FIRESTORE_EMULATOR_HOST && o.brsteelDemo,
    fixture: !!process.env.FIRESTORE_EMULATOR_HOST && o.brsteelFixture,
    tracking: (o.transporte?.volumes ?? []).map((v) => v.codigoRastreamento).filter(Boolean),
    service: o.transporte?.volumes?.[0]?.servico || '',
    freight: o.transporte?.frete ?? 0,
    fee: o.taxas?.taxaComissao ?? 0,
    paidIn: o.parcelas?.length ?? 0,
    expected: o.dataPrevista || '',
    ...progress,
    printed,
    timeline: canPick ? progress.timeline : [],
    cancelled: cancelled(o),
    revision: saleRevision(o),
    lines,
    fulfillment: fulfillment(o),
    blocked: held
      ? gate
      : changed
        ? 'Pedido alterado após a conferência. Revise antes de liberar.'
        : fulfillment(o)
          ? 'Separação indisponível para esta situação logística.'
          : cancelled(o)
            ? 'Pedido indisponível para separação.'
            : !lines.length
              ? 'Pedido sem itens.'
              : pick
                ? undefined
                : problem?.error,
  };
}
export async function listOrders(ctx: AccessContext, params: URLSearchParams): Promise<OrdersData> {
  const permissions = access(ctx);
  const range = dateRangeSchema.parse(Object.fromEntries(params));
  if (Date.parse(range.to) - Date.parse(range.from) > 92 * 86400000)
    throw new OperationError('RANGE', 'Escolha um período de até 93 dias.');
  const suggestions = new Map<string, Part[]>();
  let suggestionsUnavailable = false;
  const hints = permissions.manage
    ? Promise.all([loadActiveBrSteelSkuAssociations(), loadActiveBrSteelKitAssociations()]).catch(() => {
        suggestionsUnavailable = true;
        return null;
      })
    : null;
  const [orders, state, links] = await Promise.all([
    salesReadRepository.readOrdersForPeriod(range),
    finished.load(),
    hints,
  ]);
  const index = orderIndex(state, account());
  if (links) {
    const [aliases, kits] = links;
    for (const a of aliases) suggestions.set(a.childSku, [{ sku: a.parentSku, quantity: 1 }]);
    for (const k of kits)
      suggestions.set(
        k.kitSku,
        k.components.map((c) => ({ sku: c.parentSku, quantity: c.quantity })),
      );
  }
  const availability: OrdersData['availability'] = Object.create(null);
  if (permissions.canPlan) {
    const open = permissions.canCreateOP ? (await finished.orders()).filter((o) => o.open) : [];
    for (const p of state.products)
      if (!p.transit && !p.semiAccount && p.kind === 'final')
        availability[p.sku] = {
          open: open.filter((o) => o.sku === p.sku).reduce((n, o) => n + o.quantity, 0),
          deposit: p.deposit,
          owner: p.owner,
          quantity: 0,
        };
    for (const l of state.lots) {
      const p = index.products.get(l.sku);
      if (
        p &&
        availability[l.sku] &&
        l.status === 'active' &&
        p.deposit === l.deposit &&
        p.owner === l.owner &&
        p.account === l.account &&
        p.blingId === l.blingId
      )
        availability[l.sku].quantity += l.remaining;
    }
  }
  return {
    ...permissions,
    flow: index.flow,
    availability,
    version: state.version,
    suggestionsUnavailable,
    products: permissions.manage
      ? state.products
          .filter((p) => !p.transit && !p.semiAccount && p.kind === 'final')
          .map(({ sku, name, kind, owner, deposit }) => ({ sku, name, kind, owner, deposit }))
      : [],
    rows: orders
      .filter((o) => !('deleted' in o && o.deleted))
      .map((o) => projection(o, index, permissions.canPick, suggestions))
      .sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id)),
  };
}
function validateBinding(
  state: State,
  index: OrderIndex,
  o: SaleOrder,
  c: Extract<z.infer<typeof changes>, { action: 'bind' }>,
): Binding {
  const i = o.itens.find((l) => String(l.id) === c.line);
  check(i, 'Item removido do pedido.');
  const row = resolveLine(o, i, index);
  check(row.editable, 'Revise o cadastro próprio desse item antes de associar.');
  const key = orderKey(o, i, c.scope);
  if (c.scope === 'store')
    check(o.loja?.id && row.sku && row.sku.length <= 150, 'Vínculo permanente exige uma loja e um SKU.');
  if (row.binding)
    check(row.binding.key === key, 'Desvincule a associação anterior antes de mudar o alcance.');
  if (!c.parts.length) check(index.bindings.get(key)?.parts.length, 'Nenhum vínculo para desfazer.');
  else {
    check(!index.products.has(row.sku), 'SKU com cadastro próprio.');
    check(
      !row.sku ||
        (!state.products.some((p) => p.gtin === row.sku) &&
          !state.lots.some((l) => l.code === row.sku || l.serial === row.sku)),
      'O código já identifica um produto, lote ou serial.',
    );
    check(
      new Set(c.parts.map((p) => p.sku)).size === c.parts.length,
      'Some as quantidades dos componentes repetidos.',
    );
    const bindings = new Map(index.bindings);
    bindings.set(key, { scope: c.scope, key, parts: c.parts, source: row.sku });
    const test = resolveLine(o, i, { ...index, bindings });
    check(!test.error, test.error || 'Vínculo inválido.');
    check(test.binding?.key === key, 'Já existe um vínculo específico para esta linha.');
  }
  return { scope: c.scope, key, parts: c.parts, source: row.sku };
}
export async function changeOrders(ctx: AccessContext, raw: unknown) {
  const permissions = access(ctx);
  const { change: c, version, request } = input.parse(raw);
  if (!permissions.canPick || (c.action !== 'stage' && !permissions.manage))
    throw new OperationError('FORBIDDEN', 'Sem permissão para esta operação.', 403);
  await requireCoreWritesEnabled();
  const user = ctx.actor.userId;
  const fingerprint = digest([user, c]);
  const prior = await finished.replay(request, fingerprint);
  if (prior) return { id: prior.id };
  if (c.action === 'flow') {
    check(
      new Set(c.flow.steps.map((x) => x.toLowerCase())).size === c.flow.steps.length,
      'Use nomes diferentes para as etapas.',
    );
    const result = await finished.write({ request, fingerprint, version, user }, async () => ({
      id: request,
      actor: user,
      at: new Date().toISOString(),
      action: 'order',
      lines: [],
      note: 'Fluxo de pedidos atualizado',
      orderEvent: { flow: c.flow },
    }));
    return { id: result.event.id };
  }
  const targets = c.action === 'bind' ? [c.order] : c.orders;
  check(new Set(targets.map((t) => t.id)).size === targets.length, 'Pedido repetido.');
  const sales = await Promise.all(
    targets.map(async (t) => {
      const o = (await salesReadRepository.get(t.id)).data;
      check(
        String(o.id) === t.id && t.revision === saleRevision(o) && !cancelled(o) && !fulfillment(o),
        'Pedido cancelado ou alterado. Atualize a lista.',
      );
      return o;
    }),
  );
  const result = await finished.write({ request, fingerprint, version, user }, async (state) => {
    const index = orderIndex(state, account());
    const event: Movement = {
      id: request,
      actor: user,
      at: new Date().toISOString(),
      action: 'order',
      lines: [],
      note: '',
    };
    if (c.action === 'parcel') {
      const ids = targets.map((t) => t.id);
      const current = ids.map((id) => index.parcels.get(id));
      if (c.code) {
        check(
          !/^(BRP-|NF-)/.test(c.code) &&
            ids.length > 1 &&
            sales[0].loja?.id &&
            sales.every(
              (o) =>
                o.loja?.id === sales[0].loja.id &&
                !o.packId &&
                !o.shipmentId &&
                !orderProgress(index, String(o.id)).picked,
            ),
          'Selecione pedidos pendentes da mesma loja e sem pacote original.',
        );
        check(
          !current.some((p) => p?.parcel) && ![...index.parcels.values()].some((p) => p.parcel === c.code),
          'Já existe um pacote vinculado. Revise o agrupamento.',
        );
      } else {
        check(
          current[0]?.parcel &&
            current.every((p) => p === current[0]) &&
            current[0].ids.length === ids.length,
          'Selecione todos os pedidos do mesmo agrupamento.',
        );
      }
      event.orderEvent = {
        ids,
        parcel: c.code,
        revisions: Object.fromEntries(targets.map((t) => [t.id, t.revision])),
      };
      event.note = c.code ? 'Agrupado · ' + c.code : 'Agrupamento removido';
      return event;
    }
    if (c.action === 'bind') {
      check(!orderProgress(index, c.order.id).picked, 'Pedido já conferido.');
      const binding = validateBinding(state, index, sales[0], c);
      event.order = c.order.id;
      event.orderEvent = { binding };
      event.note =
        (binding.source || 'Item ' + c.line) +
        ' → ' +
        (binding.parts.map((p) => p.quantity + ' × ' + p.sku).join(', ') || 'Vínculo removido');
    } else {
      if (c.step === 'checkpoint') {
        const rows = sales.map((o) => projection(o, index, true, new Map()));
        const checkpoint = rows[0].nextStep;
        check(
          checkpoint &&
            rows.every(
              (r) =>
                !r.blocked &&
                !r.picked &&
                r.nextStep === checkpoint &&
                (!index.flow.separate || r.separating),
            ),
          'Confira a etapa dos pedidos.',
        );
        event.orderEvent = {
          ids: targets.map((t) => t.id),
          checkpoint,
          flowId: index.flowId,
          revisions: Object.fromEntries(sales.map((o) => [String(o.id), sheetProof(index, o)])),
        };
        event.note = 'Etapa concluída · ' + checkpoint;
        return event;
      }
      const labels = {
        sheet: 'Documento de separação gerado',
        separate: 'Em separação',
        reset: 'Retorno à fila',
        release: 'Liberado após conferência',
      };
      for (const sale of sales) {
        const row = projection(sale, index, true, new Map());
        if (c.step === 'release')
          check(row.picked && !row.blocked && !row.released, 'Confira todos os pedidos antes de liberar.');
        if (c.step === 'separate')
          check(!row.blocked && !row.picked && !row.separating, 'Confira os vínculos e a etapa dos pedidos.');
        if (c.step === 'reset')
          check(row.separating && !row.picked, 'Apenas pedidos em separação podem voltar à fila.');
        if (c.step === 'sheet') check(!row.blocked && !row.picked, 'Confira os vínculos antes de imprimir.');
      }
      event.orderEvent = {
        ids: targets.map((t) => t.id),
        step: c.step,
        proofs:
          c.step === 'sheet'
            ? Object.fromEntries(sales.map((o) => [String(o.id), sheetProof(index, o)]))
            : undefined,
      };
      event.note = labels[c.step];
    }
    return event;
  });
  return { id: result.event.id };
}

export async function createDemandOrder(ctx: AccessContext, raw: unknown) {
  const accessRights = access(ctx);
  if (!accessRights.canCreateOP) throw new OperationError('FORBIDDEN', 'Sem acesso à geração de OP.', 403);
  requireOperation(ctx, 'producao:write', '/producao/ops');
  await requireCoreWritesEnabled();
  const c = z
    .object({
      version: z.number().int().nonnegative(),
      from: z.string(),
      to: z.string(),
      sku: z.string().min(1).max(100),
      targets: z.array(target).min(1).max(500),
      quantity: z.number().int().positive().max(1000000),
      open: z.number().finite().nonnegative(),
      urgent: z.boolean(),
    })
    .strict()
    .parse(raw);
  const list = await listOrders(ctx, new URLSearchParams({ from: c.from, to: c.to }));
  const stock = list.availability[c.sku];
  check(
    stock && list.version === c.version && stock.open === c.open,
    'Estoque ou OPs mudaram. Atualize os pedidos.',
  );
  const keys = new Set(c.targets.map((t) => t.id));
  check(keys.size === c.targets.length, 'Pedido repetido.');
  let pieces = 0;
  for (const t of c.targets) {
    const r = list.rows.find((o) => o.id === t.id);
    check(r && !r.picked && !r.blocked && r.revision === t.revision, 'Pedido alterado. Atualize a demanda.');
    const amount = r.lines
      .flatMap((l) => l.needs)
      .filter((n) => n.sku === c.sku)
      .reduce((n, x) => n + x.quantity, 0);
    check(amount > 0, 'SKU ausente do pedido.');
    pieces += amount;
  }
  check(c.quantity <= pieces - stock.quantity - stock.open, 'A quantidade supera a necessidade atual.');
  const product = (await productionOrderRepository.listProducible()).data.find((p) => p.sku === c.sku);
  check(product, 'SKU sem ficha técnica e roteiro ativos. Confira Engenharia.');
  return productionOrderRepository.createManualOrder(
    {
      sku: c.sku,
      sheetId: product.sheetId,
      kind: 'semanal',
      urgent: c.urgent,
      quantity: c.quantity,
      notes: (
        'Demanda de pedidos · ' +
        c.from +
        ' a ' +
        c.to +
        ' · ' +
        [...keys].map((s) => '#' + s).join(', ')
      ).slice(0, 1950),
      demandGuard: { version: c.version, open: c.open },
    },
    { userId: ctx.actor.userId, source: 'web', clientId: null, idempotencyKey: null },
  );
}
