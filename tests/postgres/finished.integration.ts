import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Pool } from 'pg';
import { createFinishedRepository } from '@/server/persistence/finished';
import { applyMovement, type Evidence } from '@/server/operations/finished-ledger';
import { type Command, average, onHand } from '@/lib/finished/model';
import { NATIVE_RUN_ID } from '@/server/migration/operational-snapshot';

test('Acabados • OP parcial, proteção concorrente, rastreio, estorno e devolução', async (t) => {
  const url = process.env.BRSTEEL_PG_LOCAL_URL;
  assert.ok(url && new URL(url).hostname === '127.0.0.1' && new URL(url).pathname === '/brsteel_ops_local');
  const db = new Pool({ connectionString: url });
  const writer = new Pool({ connectionString: url, options: '-c role=brsteel_ops_writer' });
  t.after(async () => {
    await writer.end();
    await db.end();
  });
  await db.query('truncate brsteel_import.runs cascade');
  await db.query(
    "insert into brsteel_import.runs(id,source_project,captured_at,status,next_index,total_records,completed_at) values ($1,'brsteel-native',now(),'complete',0,0,now())",
    [NATIVE_RUN_ID],
  );
  await db.query(
    "insert into brsteel_import.state(singleton,source_project,active_run,ready,captured_at,completed_at) values(true,'demo-brsteel-auth',$1,true,now(),now())",
    [NATIVE_RUN_ID],
  );
  const {
    rows: [{ id: op }],
  } = await db.query(
    "insert into brsteel_pcp.production_orders(kind,sku,quantity,status,created_by) values ('semanal','ACABADO',97,'concluido','teste'),('corte','ACABADO',40,'concluido','teste') returning id",
  );
  const repo = createFinishedRepository(writer);
  const sku = 'ACABADO';
  const evidence: Evidence = { account: 'demo', needs: [{ sku, orderSku: sku, quantity: 65 }] };
  async function write(c: Command, request = randomUUID(), version?: number) {
    return repo.write(
      {
        request,
        version: version ?? (await repo.load()).version,
        op: c.action === 'receive' ? c.op : undefined,
        user: 'teste',
        fingerprint: JSON.stringify(c),
      },
      async (state, order) => applyMovement(state, c, request, 'teste', { ...evidence, op: order }),
    );
  }
  await write({ action: 'configure', sku, name: sku, owner: 'local', deposit: 1, kind: 'final', confirmed: true });
  assert.equal((await repo.orders()).filter((o) => o.sku === sku).length, 1);
  const first: Command = { action: 'receive', sku, op, origin: 'production', quantity: 60, document: 'A', cost: 20 };
  const key = randomUUID();
  await write(first, key);
  assert.equal((await write(first, key)).replayed, true);
  await assert.rejects(write({ ...first, quantity: 38, document: 'B' }), /OP inválida/);
  await write({ ...first, quantity: 37, document: 'B', cost: 26 });
  const state = await repo.load();
  assert.equal(average(state.lots, sku), 2162 / 97);
  const pick: Command = { action: 'pick', order: '65', scans: [{ code: sku, quantity: 65 }] };
  await assert.rejects(write({ ...pick, scans: [{ code: sku, quantity: 64 }] }), /Faltam itens/);
  assert.equal(onHand((await repo.load()).lots, sku), 97);
  const pair = await Promise.allSettled([
    write(pick, randomUUID(), state.version),
    write(pick, randomUUID(), state.version),
  ]);
  assert.equal(pair.filter((p) => p.status === 'fulfilled').length, 1);
  const picked = await repo.load();
  const event = picked.events[0];
  assert.equal(onHand(picked.lots, sku), 32);
  assert.deepEqual(
    event.lines.map((l) => l.quantity),
    [60, 5],
  );
  assert.equal(event.totalCost, 1330);
  await assert.rejects(write(pick), /já conferido/);
  await write({ action: 'undo', event: event.id, reason: 'Teste' });
  assert.equal(onHand((await repo.load()).lots, sku), 97);
  await assert.rejects(write({ action: 'undo', event: event.id, reason: 'Teste' }), /estornada/);
  const second = await write(pick);
  const ret: Command = {
    action: 'return',
    event: second.event.id,
    quantity: 5,
    lot: second.event.lines[1].lot,
    document: 'R',
  };
  await write(ret);
  await assert.rejects(write({ ...ret, document: 'R2' }), /maior/);
  await assert.rejects(write({ action: 'undo', event: second.event.id, reason: 'Teste' }), /devolução/);
  assert.equal(onHand((await repo.load()).lots, sku), 37);
  await assert.rejects(writer.query('delete from brsteel_finished.events'), /permission denied/);
});
