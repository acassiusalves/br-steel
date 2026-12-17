import { classifications, classNames } from '@/lib/finished/classification';
import { proportionalCents } from '@/lib/pcp/material-cost';
import { randomUUID } from 'node:crypto';
import {
  canPrintLot,
  lotValueCents,
  matchScan,
  onHand,
  outstanding,
  type State,
  type Product,
  type Lot,
  type Command,
  type Movement,
  type Needed,
  type Production,
  type Balance,
  type CatalogItem,
} from '@/lib/finished/model';
import { OperationError } from './common';

export function check(value: unknown, message: string): asserts value {
  if (!value) throw new OperationError('STOCK_CONFLICT', message, 409);
}
export function productOf(state: State, sku: string) {
  const p = state.products.find((row) => row.sku === sku);
  check(p, 'Cadastre o SKU como produto acabado antes de movimentar.');
  return p;
}
export type Evidence = {
  /** Origem interna do PCP. Não faz parte do comando aceito pela API. */
  completedOrder?: boolean;
  account: string;
  op?: Production;
  balance?: Balance;
  item?: CatalogItem;
  needs?: Needed[];
  saleRevision?: string;
  kind?: Product['kind'];
  parts?: Product['parts'];
  cost?: number;
};
const cents = (v: number) => Math.round(v * 100);
function allocate(
  state: State,
  cmd: Extract<Command, { action: 'pick' }>,
  needs: Needed[],
  event: Movement,
  account: string,
) {
  check(
    !state.events.some(
      (e) =>
        e.action === 'pick' &&
        e.order === cmd.order &&
        !state.events.some((r) => r.action === 'undo' && r.ref === e.id),
    ),
    'Pedido já conferido.',
  );
  event.order = cmd.order;
  const pending = needs.map((row) => ({ ...row }));
  const fifo = state.lots
    .filter((l) => l.status === 'active')
    .sort((a, b) => a.created.localeCompare(b.created) || a.code.localeCompare(b.code));
  // Reserve as leituras exatas antes das genéricas, inclusive quando o SKU aparece em vários kits.
  const scans = cmd.scans
    .map((scan) => {
      const match = matchScan(scan.code, state.products, state.lots, needs);
      check(match, 'Código desconhecido ou ambíguo.');
      return { ...scan, ...match };
    })
    .sort((a, b) => Number(!!b.lot) - Number(!!a.lot));
  for (const scan of scans) {
    const p = productOf(state, scan.sku);
    check(!p.transit, 'Saldo reservado para transferência.');
    check(
      p.kind === 'final' && !p.semiAccount && (p.owner === 'local' || p.account === account),
      'Fonte de estoque incompatível.',
    );
    let left = scan.quantity;
    const matching = pending
      .filter((r) => r.sku === p.sku && r.quantity)
      .sort((a, b) => Number(b.orderSku === scan.code) - Number(a.orderSku === scan.code));
    for (const l of fifo) {
      if (!left) break;
      if (l.sku !== p.sku || !l.remaining || (scan.lot ? l.code !== scan.lot : !!l.serial)) continue;
      check(
        l.owner === p.owner && l.deposit === p.deposit && l.account === p.account && l.blingId === p.blingId,
        'Lote fora do depósito ou vínculo configurado.',
      );
      for (const row of matching) {
        if (row.sku !== p.sku || !row.quantity) continue;
        const q = Math.min(row.quantity, left, l.remaining);
        if (!q) break;
        row.quantity -= q;
        left -= q;
        l.remaining -= q;
        event.lines.push({
          sku: p.sku,
          lot: l.code,
          quantity: q,
          volume: scan.volume ?? 1,
          deposit: p.deposit,
          owner: p.owner,
          orderSku: row.orderSku,
          lineId: row.lineId,
          productId: row.productId,
          kit: row.kit,
          unitCost: l.cost,
          ...(l.lotCents == null ? {} : {
            lineCents: lotValueCents(l, l.remaining + q)! - lotValueCents(l)!,
          }),
        });
      }
    }
    check(
      !left,
      'Produto fora do pedido, quantidade excedente ou lote sem saldo. Para peças serializadas, leia o serial.',
    );
  }
  check(pending.length && pending.every((row) => row.quantity === 0), 'Faltam itens para concluir o pedido.');
  event.note = 'Conferência concluída';
  if (event.lines.every((line) => line.unitCost != null))
    event.totalCost = event.lines.reduce((n, l) => n + (l.lineCents ?? cents(l.unitCost!) * l.quantity), 0) / 100;
}

// Executar sobre uma cópia transacional. Nenhum caminho de picking chama o ERP.
export function applyMovement(
  state: State,
  cmd: Command,
  id: string,
  actor: string,
  proof: Evidence,
): Movement {
  const event: Movement = {
    id,
    actor,
    action: cmd.action,
    at: new Date().toISOString(),
    note: '',
    lines: [],
  };
  const forSku = (sku: string) => state.lots.filter((l) => l.sku === sku && l.status !== 'void');
  function line(l: Lot, quantity: number) {
    event.lines.push({ sku: l.sku, lot: l.code, quantity, deposit: l.deposit, owner: l.owner });
  }
  function lot(code: string, status: Lot['status'] = 'active') {
    const row = state.lots.find((l) => l.code === code && l.status === status);
    check(row, 'Lote indisponível para esta operação.');
    return row;
  }
  function uniqueDocument(sku: string, doc: string) {
    check(
      !state.events.some((e) => e.document === doc && (e.sku === sku || e.lines.some((l) => l.sku === sku))),
      'Referência já registrada para o SKU.',
    );
    event.document = doc;
  }
  if (cmd.action !== 'transfer' && cmd.action !== 'cancelTransfer') {
    const sku =
      'sku' in cmd ? cmd.sku : 'lot' in cmd ? state.lots.find((l) => l.code === cmd.lot)?.sku : undefined;
    check(!state.products.some((p) => p.sku === sku && p.transit), 'Saldo reservado para transferência.');
  }
  switch (cmd.action) {
    case 'classify': {
      const ids = new Set(cmd.items.map((i) => i.id));
      const codes = new Set(cmd.items.map((i) => i.sku));
      check(ids.size === cmd.items.length && codes.size === cmd.items.length, 'Há itens repetidos na seleção.');
      check(!state.products.some((p) => codes.has(p.sku) || (p.blingId && ids.has(p.blingId))),
        'Um item já possui controle de estoque ou cadastro de kit. Revise a seleção.');
      // Reimportar uma tag acrescenta a marcação sem duplicar o item ou apagar outra tag.
      const previous = classifications(state.events, proof.account);
      const items = cmd.items.map(({ id, sku, tags }) => {
        if (cmd.value !== 'supply') return { id, sku };
        const old = previous.byId(id);
        const preserved = old?.value === 'supply' && old.sku === sku ? old.tags : undefined;
        const merged = [...new Set([...(preserved ?? []), ...(tags ?? [])])];
        return merged.length ? { id, sku, tags: merged } : { id, sku };
      });
      event.classification = { account: proof.account, items, value: cmd.value };
      event.note = classNames[cmd.value] + ' · ' + cmd.items.length + ' item(ns) · ' +
        cmd.items.slice(0, 5).map((i) => i.sku).join(', ') + (cmd.items.length > 5 ? '…' : '');
      break;
    }
    case 'configure': {
      const tags = classifications(state.events, proof.account);
      check(!tags.supplies.has(cmd.sku) && !(cmd.blingId && tags.byId(cmd.blingId)?.value === 'supply'),
        'Insumo não pode receber lote de produto acabado. Revise a classificação em Produtos.');
      const { sku, name, owner, deposit, blingId, gtin, group, kind } = cmd;
      const old = state.products.find((p) => p.sku === sku);
      const semiId = tags.semiBySku.get(sku);
      const semiAccount = semiId ? proof.account : undefined;
      if (semiId || old?.semiAccount || (blingId && tags.byId(blingId)?.value === 'semi')) {
        check(!!semiId && semiId === blingId && kind === 'final' && proof.item?.format === 'S' &&
          (!old || old.semiAccount === semiAccount), 'Confira a conta, o SKU e o ID do semiacabado.');
      }
      if (old)
        check(
          old.owner === owner &&
            old.deposit === deposit &&
            old.kind === kind &&
            (!old.blingId || old.blingId === blingId) &&
            (owner === 'local' || old.account === proof.account),
          'Use a transferência para trocar a fonte ou o depósito. Identidade e tipo são fixos.',
        );
      check(
        !state.lots.some((l) => l.serial === sku || l.code === sku || (gtin && l.serial === gtin)),
        'Código reservado por um lote.',
      );
      check(
        !state.products.some(
          (p) =>
            p.sku !== sku &&
            ((blingId && p.blingId === blingId) ||
              p.gtin === sku ||
              (gtin && (p.gtin === gtin || p.sku === gtin))),
        ),
        'SKU, GTIN ou ID Bling já vinculado.',
      );
      if (owner === 'bling' || blingId || kind === 'virtual') {
        check(
          blingId &&
            proof.item?.id === blingId &&
            proof.item.sku === sku &&
            proof.item.active &&
            !proof.item.conflict &&
            proof.kind === kind,
          'Confira o SKU exato, ID, situação e estrutura no Bling.',
        );
      }
      if (kind === 'virtual')
        check(proof.parts?.length, 'Confira os vínculos de todos os componentes do kit.');
      if (old && !old.blingId && blingId) for (const l of forSku(sku)) l.blingId = blingId;
      const p: Product = {
        semiAccount,
        parts: proof.parts,
        sku,
        name,
        owner,
        deposit,
        blingId,
        gtin,
        group,
        kind,
        account: owner === 'local' ? 'local' : proof.account,
      };
      if (old) Object.assign(old, p);
      else state.products.push(p);
      event.sku = sku;
      event.note = sku + ' • ' + owner + ' • depósito ' + deposit + ' • ' + (semiAccount ? 'Semiacabado' : kind);
      break;
    }
    case 'receive': {
      const p = productOf(state, cmd.sku);
      const rows = forSku(p.sku);
      check(p.kind === 'final', 'Kit virtual usa os lotes dos componentes.');
      const automatic = proof.completedOrder === true && cmd.origin === 'production';
      if (!automatic) check(!rows.some((l) => l.status === 'pending'), 'Concilie a entrada pendente primeiro.');
      check(!cmd.serial || cmd.quantity === 1, 'Um serial identifica uma peça.');
      if (cmd.serial)
        check(
          !state.lots.some(
            (l) =>
              l.status !== 'void' &&
              (l.serial?.toUpperCase() === cmd.serial!.toUpperCase() || l.code === cmd.serial),
          ) && !state.products.some((x) => x.gtin === cmd.serial || x.sku === cmd.serial),
          'Serial já utilizado.',
        );
      if (cmd.origin === 'production') {
        const op = proof.op;
        check(
          op &&
            !op.open &&
            op.id === cmd.op &&
            op.sku === p.sku &&
            cmd.quantity <= outstanding(state.lots, op),
          'OP inválida ou quantidade acima do saldo líquido da OP.',
        );
      } else check(!cmd.op, 'Somente produção aceita OP.');
      if (p.owner === 'bling')
        check(
          p.account === proof.account && !!p.blingId &&
            (automatic || (proof.item?.id === p.blingId && proof.item.sku === p.sku && proof.kind === 'final')),
          'Revalide a conta e o vínculo Bling.',
        );
      if (cmd.origin === 'opening') {
        check(!rows.some((l) => l.origin === 'opening'), 'Abertura já registrada. Use o inventário.');
        const count = cmd.physical;
        check(
          count !== undefined && count - onHand(rows, p.sku) === cmd.quantity,
          'A abertura deve cobrir somente a diferença da contagem.',
        );
        if (p.owner === 'bling')
          check(
            proof.balance?.physical === count,
            'Contagem divergente do saldo físico do depósito. Confira o corte.',
          );
      }
      uniqueDocument(p.sku, cmd.document);
      const costing = cmd.origin === 'production' ? proof.op?.costing : undefined;
      const cost = cmd.cost ?? (cmd.origin === 'production' ? undefined : proof.cost);
      let lotCents: number | undefined;
      if (costing?.totalCents != null && proof.op) {
        check(!cmd.cost, 'O custo já foi calculado pela OP. Deixe o custo manual em branco.');
        check(Number.isSafeInteger(costing.good) && costing.good > 0, 'Confira a quantidade líquida da OP.');
        const before = costing.good - outstanding(state.lots, proof.op);
        lotCents = proportionalCents(costing.totalCents, before + cmd.quantity, costing.good)
          - proportionalCents(costing.totalCents, before, costing.good);
      }
      if (cost !== undefined) check(cents(cost) > 0, 'Custo deve ser de pelo menos um centavo.');
      const l: Lot = {
        code: 'BS' + randomUUID().replaceAll('-', '').slice(0, 14).toUpperCase(),
        sku: p.sku,
        quantity: cmd.quantity,
        remaining: cmd.quantity,
        origin: cmd.origin,
        created: event.at,
        op: cmd.op,
        opNumber: proof.op?.number,
        ...(automatic ? { automatic: true } : {}),
        document: cmd.document,
        serial: cmd.serial,
        owner: p.owner,
        account: p.account,
        deposit: p.deposit,
        blingId: p.blingId,
        status: p.owner === 'bling' && cmd.origin !== 'opening' ? 'pending' : 'active',
        costing, lotCents,
        cost: lotCents !== undefined ? lotCents / 100 / cmd.quantity : cost === undefined ? undefined : cents(cost) / 100,
        basis: lotCents !== undefined ? 'production' : cmd.cost ? 'manual' : cost ? 'bling' : undefined,
      };
      state.lots.push(l);
      line(l, l.quantity);
      if (lotCents != null) {
        event.totalCost = lotCents / 100;
        event.lines[0].unitCost = l.cost;
        event.lines[0].lineCents = lotCents;
      }
      event.note =
        l.status === 'pending'
          ? 'Aguardando confirmação do Bling'
          : cmd.origin === 'opening'
            ? 'Abertura sem lançamento no ERP'
            : 'Recebimento local';
      break;
    }
    case 'send': {
      const l = lot(cmd.lot, 'pending');
      check(
        l.owner === 'bling' &&
          l.account === proof.account &&
          l.blingId &&
          !l.sentAt &&
          l.origin !== 'opening',
        'Envio já registrado ou indisponível.',
      );
      check(!forSku(l.sku).some(other => other.status === 'pending' && other.sentAt),
        'Concilie a entrada já enviada antes de lançar outra.');
      check(cmd.confirmation === 'ENVIAR ' + l.code, 'A confirmação não corresponde ao lote.');
      check(
        proof.balance?.physical === onHand(state.lots, l.sku),
        'Concilie o físico antes de lançar uma nova entrada.',
      );
      l.sentAt = event.at;
      line(l, l.quantity);
      event.note = 'Tentativa registrada • conferir no ERP';
      break;
    }
    case 'resolve': {
      const l = lot(cmd.lot, 'pending');
      check(l.account === proof.account, 'Conta divergente.');
      if (!cmd.confirmed && l.sentAt) {
        check(
          Date.now() - Date.parse(l.sentAt) > 60000 && proof.balance?.physical === onHand(state.lots, l.sku),
          'Aguarde e confirme que a entrada não foi lançada antes de anular.',
        );
      }
      uniqueDocument(l.sku, cmd.document);
      if (cmd.confirmed) {
        check(
          proof.balance?.physical === onHand(state.lots, l.sku) + l.quantity,
          'O saldo físico ainda não confirma a entrada. Verifique o depósito e os lançamentos em trânsito.',
        );
      }
      l.proof = cmd.document;
      l.status = cmd.confirmed ? 'active' : 'void';
      if (!cmd.confirmed) l.remaining = 0;
      line(l, l.quantity);
      event.note = cmd.confirmed ? 'Entrada conciliada' : 'Entrada anulada';
      break;
    }
    case 'pick':
      event.saleRevision = proof.saleRevision;
      allocate(state, cmd, proof.needs ?? [], event, proof.account);
      break;
    case 'return':
    case 'undo': {
      const pick = state.events.find((e) => e.id === cmd.event && e.action === 'pick');
      const previous = state.events.filter((e) => e.ref === cmd.event);
      check(pick && !previous.some((e) => e.action === 'undo'), 'Conferência ausente ou estornada.');
      event.ref = pick.id;
      event.order = pick.order;
      if (cmd.action === 'undo') {
        check(!previous.length, 'Já houve devolução. Registre o restante como retorno físico.');
        for (const part of pick.lines) {
          const l = lot(part.lot);
          check(
            !productOf(state, l.sku).transit &&
              l.owner === part.owner &&
              l.deposit === part.deposit &&
              l.remaining + part.quantity <= l.quantity,
            'Lote transferido ou saldo incompatível.',
          );
          l.remaining += part.quantity;
          line(l, part.quantity);
        }
        event.note = cmd.reason;
      } else {
        const l = lot(cmd.lot);
        check(
          pick.lines.some(
            (part) => part.lot === l.code && part.owner === l.owner && part.deposit === l.deposit,
          ),
          'Lote fora do depósito da venda.',
        );
        const sum = (e: Movement) => e.lines.reduce((n, r) => n + (r.lot === l.code ? r.quantity : 0), 0);
        check(
          cmd.quantity <= sum(pick) - previous.reduce((n, e) => n + sum(e), 0) &&
            cmd.quantity + l.remaining <= l.quantity,
          'Retorno maior que o saldo devolvível.',
        );
        if (l.owner === 'bling')
          check(
            l.account === proof.account &&
              proof.balance?.physical === onHand(state.lots, l.sku) + cmd.quantity,
            'Confirme primeiro o retorno físico no Bling.',
          );
        uniqueDocument(l.sku, cmd.document);
        l.remaining += cmd.quantity;
        line(l, cmd.quantity);
        event.note = 'Recebimento físico';
      }
      break;
    }
    case 'cancelTransfer': {
      const p = productOf(state, cmd.sku);
      check(p.transit, 'Não há transferência em trânsito.');
      if (p.owner === 'bling')
        check(
          p.account === proof.account && proof.balance?.physical === onHand(state.lots, p.sku),
          'Reconcilie a origem no Bling.',
        );
      uniqueDocument(p.sku, cmd.document);
      event.sku = p.sku;
      event.note = 'Reserva cancelada • ' + p.sku;
      delete p.transit;
      break;
    }
    case 'startTransfer':
    case 'transfer': {
      const p = productOf(state, cmd.sku);
      const rows = forSku(p.sku);
      check(
        p.kind === 'final' &&
          !rows.some((l) => l.status === 'pending') &&
          (p.owner !== cmd.owner || p.deposit !== cmd.deposit),
        'Verifique pendências, fonte e depósito de destino.',
      );
      if (cmd.action === 'startTransfer') {
        check(cmd.owner !== 'bling' || p.blingId, 'Vincule o ID Bling antes da transferência.');
        if (p.owner === 'bling')
          check(
            p.account === proof.account && proof.balance?.physical === onHand(rows, p.sku),
            'Concilie o depósito de origem no Bling.',
          );
        uniqueDocument(p.sku, cmd.document);
        event.sku = p.sku;
        event.note = p.owner + ' ' + p.deposit + ' → ' + cmd.owner + ' ' + cmd.deposit + ' • reservado';
        p.transit = { owner: cmd.owner, deposit: cmd.deposit };
        for (const l of rows) line(l, l.remaining);
        break;
      }
      check(
        p.transit?.owner === cmd.owner && p.transit.deposit === cmd.deposit,
        'Confira a reserva e o destino da transferência.',
      );
      if (cmd.owner === 'bling')
        check(
          p.blingId &&
            proof.item?.id === p.blingId &&
            proof.kind === 'final' &&
            proof.balance?.physical === onHand(rows, p.sku),
          'Vínculo ou saldo de destino divergente.',
        );
      if (p.owner === 'bling') check(proof.account === p.account, 'Conta de origem divergente.');
      uniqueDocument(p.sku, cmd.document);
      event.sku = p.sku;
      event.note = p.owner + ' ' + p.deposit + ' → ' + cmd.owner + ' ' + cmd.deposit;
      delete p.transit;
      p.owner = cmd.owner;
      p.deposit = cmd.deposit;
      p.account = cmd.owner === 'local' ? 'local' : proof.account;
      for (const l of rows) {
        line(l, l.remaining);
        l.deposit = p.deposit;
        l.owner = p.owner;
        l.account = p.account;
      }
      break;
    }
    case 'count': {
      const l = lot(cmd.lot);
      check(cmd.quantity <= l.quantity, 'Acima da entrada original. Registre um novo lote.');
      const delta = cmd.quantity - l.remaining;
      if (l.owner === 'bling')
        check(
          l.account === proof.account && proof.balance?.physical === onHand(state.lots, l.sku) + delta,
          'Ajuste divergente do físico no Bling.',
        );
      uniqueDocument(l.sku, cmd.document);
      event.note = 'Contagem ' + l.remaining + ' → ' + cmd.quantity;
      l.remaining = cmd.quantity;
      line(l, delta);
      break;
    }
    case 'print': {
      const batch = [cmd, ...(cmd.additional ?? [])];
      check(batch.reduce((n, item) => n + item.copies, 0) <= 500, 'Limite de 500 etiquetas por impressão.');
      check(new Set(batch.map((item) => item.lot)).size === batch.length, 'Lote repetido.');
      for (const item of batch) {
        const l = state.lots.find(row => row.code === item.lot);
        check(l && canPrintLot(l),
          'Lote indisponível para impressão.');
        check(
          !state.products.some((p) => p.sku === l.sku && p.transit),
          'Saldo reservado para transferência.',
        );
        check(item.copies <= l.remaining, 'Cópias acima do saldo.');
        check(
          cmd.reprint ||
            !state.events.some((e) => e.action === 'print' && e.lines.some((row) => row.lot === l.code)),
          'Confirme a reimpressão.',
        );
        line(l, item.copies);
      }
      event.note = (cmd.reprint ? 'Reimpressão' : 'Impressão') + ' • ' + cmd.layout;
      break;
    }
  }
  return event;
}
