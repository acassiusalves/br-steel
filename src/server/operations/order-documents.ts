import 'server-only';
import { z } from 'zod';
import { PDFDocument } from 'pdf-lib';
import { requireOperation, requireWebPage, OperationError } from './common';
import { type AccessContext } from '@/server/access/types';
import { salesReadRepository } from '@/server/persistence/sales';
import { adminDb } from '@/lib/firebase-admin';
import { saleRevision, cancelled } from './orders';
import { check } from './finished-ledger';
import type { SaleOrder } from '@/types/sale-order';
const input = z
  .object({
    kind: z.enum(['transport', 'invoice', 'melhor']),
    targets: z
      .array(
        z
          .object({ id: z.string().regex(/^[1-9]\d{0,18}$/), revision: z.string().regex(/^[a-f0-9]{64}$/) })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

function allowed(raw: string, host: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new OperationError('URL', 'Link de impressão indisponível.');
  }
  check(
    u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      (u.hostname === host || u.hostname.endsWith('.' + host)),
    'Domínio de documento não autorizado.',
  );
  return u.href;
}
async function read(url: string, options: RequestInit = {}) {
  const r = await fetch(url, {
    ...options,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });
  check(r.ok, 'O provedor não disponibilizou o documento. Confira a conta e a situação do envio.');
  return r;
}
async function pdf(r: Response) {
  check(r.body, 'Documento indisponível.');
  const stream = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await stream.read();
    if (part.done) break;
    size += part.value.length;
    if (size > 8000000) {
      await stream.cancel();
      throw new OperationError('SIZE', 'Documento excede 8 MB.');
    }
    chunks.push(part.value);
  }
  const bytes = Buffer.concat(chunks);
  check(
    bytes.subarray(0, 5).toString() === '%PDF-',
    'O link não retornou PDF. Abra o documento individualmente.',
  );
  return bytes;
}

async function mercado(o: SaleOrder) {
  const order = String(o.numeroLoja || '');
  check(/^\d{5,22}$/.test(order), 'Informe o código original da venda do Mercado Livre.');
  const map = JSON.parse(process.env.BRSTEEL_ML_STORES || '{}');
  const account = map[String(o.loja?.id)];
  check(
    typeof account === 'string' && /^[\w-]{1,128}$/.test(account),
    'Loja sem conta do Mercado Livre vinculada para impressão.',
  );
  const c = (await adminDb.collection('mercadoLivreAccounts').doc(account).get()).data();
  const seller = String(c?.sellerId || c?.userId || account);
  check(
    c?.accessToken &&
      c.apiStatus !== 'invalid' &&
      Number(c.expiresAt) > Date.now() + 30000 &&
      /^\d+$/.test(seller),
    'Conta Mercado Livre indisponível. Confira a conexão.',
  );
  const headers = { Authorization: 'Bearer ' + c.accessToken };
  const base = 'https://api.mercadolibre.com';
  const sale = await (await read(base + '/orders/' + order, { headers })).json();
  const ship = String(sale.shipping?.id || '');
  check(
    String(sale.id) === order &&
      sale.status !== 'cancelled' &&
      String(sale.seller?.id) === seller &&
      /^\d+$/.test(ship) &&
      (!o.shipmentId || String(o.shipmentId) === ship),
    'Envio ou vendedor divergente.',
  );
  return {
    key: 'ml-' + ship,
    bytes: await pdf(
      await read(base + '/shipment_labels?shipment_ids=' + ship + '&response_type=pdf', { headers }),
    ),
  };
}
async function melhor(orders: SaleOrder[]) {
  const token = process.env.BRSTEEL_MELHOR_ENVIO_TOKEN;
  const agent = process.env.BRSTEEL_MELHOR_ENVIO_AGENT;
  check(token && agent, 'Configure a conta do Melhor Envio para consultar etiquetas já geradas.');
  const headers = {
    Authorization: 'Bearer ' + token,
    'User-Agent': agent,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const base = 'https://melhorenvio.com.br/api/v2/me/';
  const ids = new Set<string>();
  for (const o of orders) {
    const tracking = o.transporte?.volumes?.map((v) => v.codigoRastreamento).filter(Boolean) ?? [];
    const code = o.melhorEnvioId || tracking[0];
    check(code && /^[\w-]{5,64}$/.test(code), 'O pedido precisa de rastreio ou ID do Melhor Envio.');
    const result = await (
      await read(
        base + (o.melhorEnvioId ? 'orders/' + code : 'orders/search?q=' + encodeURIComponent(code)),
        { headers },
      )
    ).json();
    const matches = (o.melhorEnvioId ? [result] : (result.data ?? result)).filter(
      (v: { id: string; tracking?: string; self_tracking?: string }) =>
        o.melhorEnvioId
          ? v.id === o.melhorEnvioId
          : tracking.some((t) => t === v.tracking || t === v.self_tracking),
    );
    check(
      matches.length === 1 &&
        z.string().uuid().safeParse(matches[0].id).success &&
        matches[0].generated_at &&
        !matches[0].cancelled_at,
      'Etiqueta ausente, cancelada, ambígua ou ainda não gerada no Melhor Envio.',
    );
    ids.add(matches[0].id);
  }
  const print = await (
    await read(base + 'shipment/print', {
      headers,
      method: 'POST',
      body: JSON.stringify({ orders: [...ids], mode: 'private' }),
    })
  ).json();
  return { url: allowed(print.url, 'melhorenvio.com.br') };
}
export async function orderDocuments(ctx: AccessContext, raw: unknown) {
  requireWebPage(ctx, '/vendas');
  requireOperation(ctx, 'vendas:read');
  requireWebPage(ctx, '/estoque');
  requireOperation(ctx, 'estoque:read');
  if (!['Operador', 'Administrador'].includes(ctx.actor.role))
    throw new OperationError('DENIED', 'Sem acesso à expedição.', 403);
  const { kind, targets } = input.parse(raw);
  const orders = await Promise.all(
    targets.map(async (t) => {
      const sale = (await salesReadRepository.get(t.id)).data;
      check(
        String(sale.id) === t.id && !cancelled(sale) && saleRevision(sale) === t.revision,
        'Pedido alterado ou cancelado. Atualize a lista.',
      );
      return sale;
    }),
  );
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    check(
      orders.every((o) => o.brsteelFixture === true),
      'O ambiente local não solicita documentos externos. Use as simulações ou selecione os PDFs recebidos.',
    );
    return {
      demo: orders.map((o) => ({
        id: o.id,
        number: o.notaFiscal?.numero,
        tracking: o.transporte?.volumes?.[0]?.codigoRastreamento,
      })),
    };
  }
  if (kind === 'melhor') return melhor(orders);
  const output = await PDFDocument.create();
  const seen = new Set<string>();
  let total = 0;
  for (const o of orders) {
    let file: { key: string; bytes: Buffer };
    if (kind === 'invoice') {
      const nf = o.notaFiscal;
      check(nf?.id && (nf.linkPDF || nf.linkDanfe), 'Pedido sem PDF de nota disponível.');
      file = {
        key: 'nf-' + nf.id,
        bytes: await pdf(await read(allowed(nf.linkPDF || nf.linkDanfe || '', 'bling.com.br'))),
      };
    } else file = await mercado(o);
    if (seen.has(file.key)) continue;
    seen.add(file.key);
    total += file.bytes.length;
    check(total <= 20000000, 'Reduza o lote de impressão.');
    const source = await PDFDocument.load(file.bytes);
    check(source.getPageCount() > 0 && source.getPageCount() <= 50, 'Número de páginas inválido.');
    for (const page of await output.copyPages(source, source.getPageIndices())) output.addPage(page);
  }
  return { pdf: await output.saveAsBase64() };
}
