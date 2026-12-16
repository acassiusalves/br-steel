import 'server-only';
import { account } from '@/server/integrations/finished-bling';
import { z } from 'zod';
import { type AccessContext } from '@/server/access/types';
import { salesReadRepository } from '@/server/persistence/sales';
import { finished } from '@/server/persistence/finished';
import { monthRange, orderIndex, orderProgress } from '@/lib/finished/orders';
import { check } from './finished-ledger';
import { requireWebPage, requireOperation } from './common';
import { cancelled, fulfillment, saleRevision } from './orders';

function parcel(raw: string) {
  if (!raw.startsWith('{')) return raw;
  let data: unknown;
  try {
    data = JSON.parse(raw.replace(/("id"\s*:\s*)(\d{15,})(?=\s*[,}])/g, '$1"$2"'));
  } catch {
    return '';
  }
  const value = z.object({ id: z.union([z.string(), z.number().int().safe()]) }).parse(data);
  return String(value.id);
}
export async function scanOrders(ctx: AccessContext, raw: string) {
  requireWebPage(ctx, '/vendas');
  requireOperation(ctx, 'vendas:read');
  requireWebPage(ctx, '/estoque');
  requireOperation(ctx, 'estoque:read');
  check(['Administrador', 'Operador'].includes(ctx.actor.role), 'Sem acesso ao picking.');
  const code = parcel(z.string().trim().min(1).max(1024).parse(raw)).toUpperCase();
  check(/^[A-Z0-9._\-/]{1,80}$/.test(code), 'Código de venda ou rastreio inválido.');
  const { to } = monthRange(),
    from = new Date(Date.parse(to) - 92 * 86400000).toISOString().slice(0, 10);
  const index = orderIndex(await finished.load(), account());
  const orders = await salesReadRepository.readOrdersForPeriod({ from, to });
  const manual = (o: (typeof orders)[number]) => index.parcels.get(String(o.id));
  const groupOf = (o: (typeof orders)[number]) => manual(o)?.parcel || o.packId || o.shipmentId;
  const matches = orders.filter((o) =>
    [
      manual(o)?.parcel,
      o.numeroLoja,
      o.numero,
      o.shipmentId,
      o.packId,
      o.notaFiscal?.chaveAcesso,
      o.notaFiscal?.numero ? 'NF-' + o.notaFiscal.numero : null,
      ...(o.transporte?.volumes ?? []).map((v) => v.codigoRastreamento),
    ].some((s) => s && String(s).trim().toUpperCase() === code),
  );
  if (!matches.length) return { ids: [] };
  const head = matches[0],
    group = groupOf(head);
  const same = (o: typeof head) =>
    !!group &&
    !!head.loja?.id &&
    o.loja?.id === head.loja.id &&
    groupOf(o) === group &&
    (!manual(head)?.parcel || manual(head) === manual(o));
  check(
    matches.length === 1 || matches.every(same),
    'Código ambíguo. Use BRP ou #ID para identificar o pedido.',
  );
  const queue = group && same(head) ? orders.filter(same) : matches;
  check(
    queue.length <= 50 && queue.every((o) => !cancelled(o) && !fulfillment(o)),
    'Há pedido cancelado, finalizado ou indisponível. Revise o pacote em Pedidos.',
  );
  const membership = manual(head);
  if (membership?.parcel)
    check(
      membership.ids.length === queue.length &&
        queue.every((o) => membership.revisions[String(o.id)] === saleRevision(o)),
      'O grupo mudou ou está incompleto. Confira os pedidos antes de separar.',
    );
  const ids = queue.map((o) => String(o.id)).filter((id) => !orderProgress(index, id).picked);
  check(ids.length, 'Pedido já conferido.');
  return { ids, group };
}
