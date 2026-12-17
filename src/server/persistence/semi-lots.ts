import 'server-only';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Allocation, MaterialEvent } from '@/lib/pcp/material-release';
import { lotValueCents, type Lot, type Movement, type Product } from '@/lib/finished/model';
import { account } from '@/server/integrations/finished-bling';
import { OperationError } from '@/server/operations/common';
import { recordWriteAudit, type WriteActor } from './write-audit';

function reject(message: string): never {
  throw new OperationError('MATERIAL_CONFLICT', message, 409);
}

// Mesma transação e trava dos lançamentos de estoque. Não gera saída externa.
export async function consumeSemiLots(db: PoolClient, line: Allocation, event: MaterialEvent, op: number, actor: WriteActor) {
  const { sku, source, deposit } = line;
  const quantity = event.quantity;
  if (!quantity || quantity < 0 || !Number.isSafeInteger(quantity)) reject('Informe peças inteiras para baixar os lotes de ' + sku + '.');
  const p: Product | undefined = (await db.query('select body from brsteel_finished.products where sku=$1 for update', [sku])).rows[0]?.body;
  if (!p || !p.semiAccount || p.semiAccount !== account() || p.owner !== source || p.transit || p.deposit !== deposit ||
      JSON.stringify(['semi', p.semiAccount, p.blingId]) !== line.ref)
    reject('Revise a origem e o depósito do semiacabado ' + sku + '.');
  const { rows } = await db.query(`select body from brsteel_finished.lots where sku=$1
    and body->>'status'='active' and (body->>'remaining')::int > 0
    order by body->>'created', code for update`, [sku]);
  const id = randomUUID();
  const movement: Movement = { id, sku, action: 'consume', actor: actor.userId, at: event.at,
    note: 'OP ' + op + ' · ' + sku + ' · ' + quantity + ' un.', lines: [] };
  let left = quantity;
  let cents: number | undefined = 0;
  for (const row of rows) {
    if (!left) break;
    const lot: Lot = row.body;
    if (lot.deposit !== deposit || lot.owner !== source || lot.account !== p.account || lot.blingId !== p.blingId)
      reject('Confira os lotes do depósito de ' + sku + '.');
    const used = Math.min(left, lot.remaining);
    const before = lotValueCents(lot);
    lot.remaining -= used;
    left -= used;
    const lineCents = before == null ? undefined : before - lotValueCents(lot)!;
    cents = cents == null || lineCents == null ? undefined : cents + lineCents;
    movement.lines.push({ sku, lot: lot.code, owner: source, quantity: used, deposit, unitCost: lot.cost, lineCents });
    await db.query('update brsteel_finished.lots set body=$2 where code=$1', [lot.code, lot]);
  }
  if (left) reject('Saldo de lotes insuficiente para ' + sku + '. Confira as entradas e a conciliação.');
  if (cents == null) delete event.unitCost;
  else {
    movement.totalCost = cents / 100;
    event.unitCost = Number((movement.totalCost / quantity).toFixed(8));
  }
  event.movement = id;
  await db.query('insert into brsteel_finished.events(request,fingerprint,body) values ($1,$2,$3)',
    [id, 'pcp:consume:' + id, movement]);
  await recordWriteAudit(db, { operation: 'finished.consume', actor, target: { collection: 'finished.events', id } });
}
