import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Pool } from 'pg';
import type { QueueBlingBalance } from '@/server/integrations/bling-catalog';
import { createPostgresPromotionSupply } from '@/server/persistence/promotion-supply';

const url = process.env.BRSTEEL_PG_LOCAL_URL;
assert.ok(url);
assert.equal(new URL(url).hostname, '127.0.0.1');
assert.equal(new URL(url).pathname, '/brsteel_ops_local');
const pool = new Pool({ connectionString: url, max: 1 });
after(async () => pool.end());

test('abastecimento cruza códigos exatos, notas completas, saldo virtual e OP-mãe de reposição sem escrever', async () => {
  const db = await pool.connect();
  const now = Date.parse('2026-12-15T02:30:00Z');
  try {
    await db.query('begin');
    await db.query('truncate brsteel_pcp.sales_invoices, brsteel_pcp.sales_invoice_items');
    await db.query(`insert into brsteel_pcp.bling_products
      (sku, bling_id, format, stock_min, active, has_structure, structure_stock_type, queue_synced_at) values
      ('SUPPLY-SIMPLE', 900001, 'S', 10, true, false, '', '2026-12-14T13:00:00Z'),
      ('SUPPLY-EMPTY', 900002, 'S', 0, true, false, null, '2026-12-14T13:00:00Z'),
      ('SUPPLY-IGNORED', 900003, 'S', 5, true, false, null, '2026-12-14T13:00:00Z'),
      ('SUPPLY-KIT', 900004, 'E', 1, true, true, 'V', '2026-12-14T13:00:00Z'),
      ('SUPPLY-OLD', 900005, 'S', 1, true, false, null, '2026-12-12T13:00:00Z'),
      ('SUPPLY-NO-MIN', 900006, 'S', null, true, false, null, '2026-12-14T13:00:00Z'),
      ('SUPPLY-INACTIVE', 900007, 'S', 1, false, false, null, '2026-12-14T13:00:00Z'),
      ('SUPPLY-PHYSICAL', 900008, 'S', 1, true, false, null, '2026-12-14T13:00:00Z'),
      ('SUPPLY-DUP', 900010, 'S', 1, true, false, null, '2026-12-14T13:00:00Z')`);
    await db.query(`insert into brsteel_pcp.sales_invoice_sync_state (singleton, covered_from, covered_to, listed_at)
      values (true, '2026-09-21', '2026-12-14', '2026-12-15T02:10:00Z')
      on conflict (singleton) do update set covered_from = excluded.covered_from, covered_to = excluded.covered_to,
        listed_at = excluded.listed_at`);
    await db.query(`insert into brsteel_pcp.sales_invoices (bling_id, issued_at, situation, items_situation) values
      (901001, '2026-09-21T03:00:00Z', 5, 5),
      (901002, '2026-12-14T02:59:59Z', 5, 5),
      (901003, '2026-12-14T03:00:00Z', 5, 5),
      (901004, '2026-12-13T20:00:00Z', 2, 2),
      (901005, '2026-12-13T21:00:00Z', 5, null)`);
    await db.query(`insert into brsteel_pcp.sales_invoice_items (invoice_id, position, sku, quantity, cfop) values
      (901001, 0, 'SUPPLY-SIMPLE', 20, '5101'), (901002, 0, 'SUPPLY-SIMPLE', 24, '6401'),
      (901002, 1, 'SUPPLY-IGNORED', 1001, '5101'), (901002, 2, 'SUPPLY-SIMPLE', 70, '5910'),
      (901003, 0, 'SUPPLY-SIMPLE', 90, '5101'), (901004, 0, 'SUPPLY-SIMPLE', 35, '5101')`);
    const mother = (await db.query<{ id: string }>(`insert into brsteel_pcp.production_orders
      (sku, kind, quantity, status, created_by) values ('SUPPLY-SIMPLE', 'semanal', 20, 'produzindo', 'fixture') returning id`)).rows[0].id;
    await db.query(`insert into brsteel_pcp.production_orders
      (sku, kind, quantity, status, created_by, parent_order_id, origin, priority, bling_order_id, bling_order_number) values
      ('SUPPLY-SIMPLE', 'semanal', 3, 'produzindo', 'fixture', null, 'fila', 'urgente', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'produzindo', 'fixture', $1, 'fila', 'estoque', null, null),
      ('SUPPLY-SIMPLE', 'corte', 90, 'produzindo', 'fixture', null, 'fila', 'estoque', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'a_produzir', 'fixture', null, 'fila', 'estoque', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'suspenso', 'fixture', null, 'fila', 'estoque', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'encerrado', 'fixture', null, 'fila', 'estoque', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'concluido', 'fixture', null, 'fila', 'estoque', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'produzindo', 'fixture', null, 'fila', 'fulfillment', null, null),
      ('SUPPLY-SIMPLE', 'semanal', 90, 'produzindo', 'fixture', null, 'pedido', 'urgente', 900090, '090')`, [mother]);
    await db.query(`with line as (
      insert into brsteel_pcp.production_lines (name) values ('SUPPLY-TEST') returning id
    ), phase as (
      insert into brsteel_pcp.production_phases (line_id, name, position) select id, 'Supply test', 0 from line returning id
    ), operation as (
      insert into brsteel_pcp.production_operations (phase_id, code, name) select id, 'SUPPLY-TEST', 'Supply test' from phase returning id
    ), step as (
      insert into brsteel_pcp.production_order_steps (order_id, operation_id, position) select $1, id, 0 from operation returning id
    ), reason as (
      insert into brsteel_pcp.loss_reasons (name) values ('SUPPLY-TEST') returning id
    ) insert into brsteel_pcp.production_order_losses (order_id, step_id, quantity, reason_id, created_by)
      select $1, step.id, 6, reason.id, 'fixture' from step cross join reason`, [mother]);
    await db.query('set local role brsteel_ops_reader');

    const calls: number[][] = [];
    const catalogCalls: URL[] = [];
    const calledBalances = new Map<number, QueueBlingBalance>([
      [900001, { value: 90, source: 'virtual' }], [900002, { value: 0, source: 'virtual' }],
      [900003, { value: 500, source: 'total' }], [900008, { value: 500, source: 'fisico' }],
      [900005, { value: 60, source: 'virtual' }], [900009, { value: 100, source: 'virtual' }],
    ]);
    // Compartilha a transação da fixture com a conexão de leitura usada pelo repositório.
    const repository = createPostgresPromotionSupply(db as unknown as Pool, async ids => {
      calls.push([...ids]);
      return calledBalances;
    }, () => now, async value => {
      const url = new URL(value);
      catalogCalls.push(url);
      if (url.pathname.endsWith('/produtos')) return { data: [
        { codigo: 'SUPPLY-SIMPLE', id: 900001 }, { codigo: 'SUPPLY-LIVE', id: 900009 },
        { codigo: 'SUPPLY-EMPTY', id: 900002 }, { codigo: 'SUPPLY-IGNORED', id: 900003 },
        { codigo: 'SUPPLY-PHYSICAL', id: 900008 }, { codigo: 'SUPPLY-OLD', id: 900005 },
        { codigo: 'SUPPLY-DUP', id: 900010 }, { codigo: 'SUPPLY-DUP', id: 900011 },
        { codigo: 'SUPPLY-SERVICE', id: 900012 },
      ] };
      const id = Number(url.pathname.split('/').at(-1));
      const base = { id, tipo: 'P', formato: 'S', situacao: 'A', estoque: { minimo: 7 }, estrutura: { tipoEstoque: '', componentes: [] } };
      if (id === 900005) return { data: { ...base, codigo: 'SUPPLY-OLD' } };
      if (id === 900009) return { data: { ...base, codigo: 'SUPPLY-LIVE' } };
      if (id === 900012) return { data: { ...base, codigo: 'SUPPLY-SERVICE', tipo: 'S' } };
      return {};
    });
    const skus = ['SUPPLY-SIMPLE', 'SUPPLY-EMPTY', 'SUPPLY-IGNORED', 'SUPPLY-OLD', 'SUPPLY-LIVE', 'supply-simple',
      'SUPPLY-SIMPLE ', 'SUPPLY-DUP', 'SUPPLY-SERVICE', 'SUPPLY-KIT', 'SUPPLY-NO-MIN', 'SUPPLY-INACTIVE', 'SUPPLY-PHYSICAL'];
    const result = await repository.readPromotionSupply(skus, true);
    assert.equal(result.from, '2026-09-21');
    assert.equal(result.to, '2026-12-13');
    assert.equal(result.pendingInvoices, 1);
    assert.match(result.warnings.join(' '), /NF-e com itens incompletos/);
    assert.equal(result.rows.length, skus.length);
    const [simple, empty, ignored, old, live, ...unverified] = result.rows;
    assert.match(simple.issue!, /sincronização/);
    assert.deepEqual(simple, { sku: 'SUPPLY-SIMPLE', stock: 90, minimum: 10, sold: null, inProduction: 17, issue: simple.issue });
    assert.deepEqual({ stock: empty.stock, min: empty.minimum, sold: empty.sold, production: empty.inProduction },
      { stock: 0, min: 0, sold: null, production: 0 });
    assert.equal(ignored.sold, null);
    assert.equal(ignored.stock, null);
    assert.equal(old.stock, 60);
    assert.equal(old.minimum, 7);
    assert.equal(live.stock, 100);
    assert.ok(unverified.every(row => row.stock === null && row.issue));
    assert.match(unverified[2].issue!, /Mais de um cadastro/);
    assert.match(unverified[3].issue!, /produto simples/);
    assert.deepEqual(calls, [[900001, 900002, 900003, 900005, 900008, 900009]]);
    assert.deepEqual(catalogCalls.map(url => url.pathname).sort(), [
      '/Api/v3/produtos', '/Api/v3/produtos/900005', '/Api/v3/produtos/900009', '/Api/v3/produtos/900012',
    ]);
    const persisted = await db.query(`select sku, stock_min from brsteel_pcp.bling_products where sku in ('SUPPLY-OLD', 'SUPPLY-LIVE')`);
    assert.deepEqual(persisted.rows, [{ sku: 'SUPPLY-OLD', stock_min: '1.00000' }]);

    await db.query('reset role');
    await db.query('update brsteel_pcp.sales_invoices set items_situation = situation where bling_id = 901005');
    await db.query('set local role brsteel_ops_reader');
    const withoutProduction = await repository.readPromotionSupply(['SUPPLY-EMPTY', 'SUPPLY-SIMPLE', 'SUPPLY-IGNORED', 'SUPPLY-OLD', 'SUPPLY-LIVE'], false);
    assert.equal(withoutProduction.rows[0].sold, 0);
    assert.equal(withoutProduction.rows[1].inProduction, null);
    assert.equal(withoutProduction.rows[1].sold, 44);
    assert.equal(withoutProduction.rows[2].sold, null);
    assert.equal(withoutProduction.rows[4].sold, 0);
    assert.equal(calls.length, 1);
    assert.equal(catalogCalls.length, 4);

    const absentSkus = Array.from({ length: 30 }, (_, i) => `SUPPLY-ABSENT-${i}`);
    const limited = await repository.readPromotionSupply(absentSkus, false);
    assert.equal(catalogCalls.at(-1)?.searchParams.getAll('codigos[]').length, 24);
    assert.match(limited.warnings.join(' '), /Cadastro de 6 SKU/);

    await db.query('reset role');
    await db.query(`update brsteel_pcp.sales_invoice_sync_state set listed_at = '2026-12-14T00:00:00Z'`);
    await db.query('set local role brsteel_ops_reader');
    const stale = await repository.readPromotionSupply(['SUPPLY-SIMPLE'], false);
    assert.equal(stale.rows[0].stock, 90);
    assert.equal(stale.rows[0].sold, null);
    assert.match(stale.warnings.join(' '), /desatualizada/);
  } finally {
    await db.query('rollback');
    db.release();
  }
});
