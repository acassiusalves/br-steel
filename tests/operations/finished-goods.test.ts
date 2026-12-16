import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { applyMovement, type Evidence } from '@/server/operations/finished-ledger';
import { onHand, type Command, type State } from '@/lib/finished/model';
import { catalogFromRows } from '@/server/integrations/finished-bling';
import { move, overview } from '@/server/operations/finished';
import { context } from './fixtures';

const sku = 'P-01';
function fixture() {
  const item = catalogFromRows([
    { codigo: sku, nome: sku, id: 1, situacao: 'A', tipo: 'P', formato: 'S', precoCusto: 5 },
  ])[0];
  const state: State = { products: [], lots: [], events: [] };
  const proof: Evidence = {
    account: 'conta',
    item,
    kind: 'final',
    balance: { physical: 10, virtual: 4, asOf: '2026-12-01' },
    cost: item.cost,
  };
  function apply(c: Command, extra: Partial<Evidence> = {}) {
    const draft = structuredClone(state);
    const e = applyMovement(draft, c, randomUUID(), 'teste', { ...proof, ...extra });
    draft.events.unshift(e);
    Object.assign(state, draft);
    return e;
  }
  apply({
    action: 'configure',
    sku,
    name: sku,
    owner: 'bling',
    deposit: 1,
    blingId: 1,
    kind: 'final',
    confirmed: true,
  });
  return { apply, state };
}
it('abre apenas o físico confirmado e não replica o saldo virtual ou a entrada', () => {
  const { apply, state } = fixture();
  const c: Command = { action: 'receive', origin: 'opening', sku, quantity: 10, physical: 10, document: 'A' };
  expect(() => apply({ ...c, physical: 4, quantity: 4 })).toThrow(/divergente/);
  apply(c);
  expect(() => apply(c)).toThrow(/abertura/i);
  expect(onHand(state.lots, sku)).toBe(10);
  expect(state.lots[0].basis).toBe('bling');
  const pick: Command = { action: 'pick', order: '1', scans: [{ code: sku, quantity: 4 }] };
  const needs = [{ sku, orderSku: 'KIT', quantity: 4 }];
  expect(() => apply(pick, { needs, account: 'outra' })).toThrow(/Fonte/);
  expect(apply(pick, { needs }).lines[0]).toMatchObject({ orderSku: 'KIT', owner: 'bling', deposit: 1 });
  expect(onHand(state.lots, sku)).toBe(6);
});
it('lote pendente exige confirmação, serial único e reimpressão explícita', () => {
  const { apply, state } = fixture();
  const c: Command = { action: 'receive', origin: 'external', sku, quantity: 1, serial: 'S1', document: 'NF-A' };
  const lot = apply(c).lines[0].lot;
  expect(onHand(state.lots, sku)).toBe(0);
  const confirmation: Command = { action: 'resolve', lot, confirmed: true, document: 'ERP-1' };
  expect(() => apply(confirmation)).toThrow(/físico/);
  apply(confirmation, { balance: { physical: 1, virtual: 0, asOf: '' } });
  expect(() => apply({ ...c, document: 'NF-B' })).toThrow(/Serial/);
  const print: Command = { action: 'print', lot, layout: 'thermal', copies: 1, reprint: false };
  apply(print);
  expect(() => apply(print)).toThrow(/reimpressão/);
  apply({ ...print, reprint: true });
  const pick: Command = { action: 'pick', order: '1', scans: [{ code: sku, quantity: 1 }] };
  const needs = [{ sku, orderSku: sku, quantity: 1 }];
  expect(() => apply(pick, { needs })).toThrow(/serial/);
  apply({ ...pick, scans: [{ code: 'S1', quantity: 1 }] }, { needs });
  expect(onHand(state.lots, sku)).toBe(0);
});
it('envio incerto fica bloqueado contra repetição e transferência', () => {
  const { apply, state } = fixture();
  const lot = apply({ action: 'receive', origin: 'external', sku, quantity: 3, document: 'NF-A' }).lines[0].lot;
  const send: Command = { action: 'send', lot, confirmation: 'ENVIAR ' + lot };
  apply(send, { balance: { physical: 0, virtual: 0, asOf: '' } });
  expect(() => apply(send)).toThrow(/já registrado/);
  expect(() =>
    apply({ action: 'transfer', sku, deposit: 2, owner: 'local', document: 'doc', confirmed: true }),
  ).toThrow(/pendências/);
  expect(onHand(state.lots, sku)).toBe(0);
});
it('bloqueia escrita do vendedor, MCP e sessão inválida antes de consultar o ERP', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  const admin = context();
  await expect(move(context('Vendedor'), {})).rejects.toMatchObject({ status: 403 });
  await expect(overview({ ...admin, active: false }, new URLSearchParams())).rejects.toMatchObject({ status: 403 });
  await expect(move({ ...admin, actor: { ...admin.actor, source: 'mcp' } }, {})).rejects.toMatchObject({
    status: 403,
  });
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRestore();
});
it('reserva a origem até confirmação do destino, permite cancelar e mantém o custo', () => {
  const { apply, state } = fixture();
  apply({ action: 'receive', origin: 'opening', sku, quantity: 10, physical: 10, document: 'A' });
  const start: Command = { action: 'startTransfer', sku, deposit: 2, owner: 'local', document: 'reserva' };
  apply(start);
  expect(() =>
    apply(
      { action: 'pick', order: '1', scans: [{ code: sku, quantity: 1 }] },
      { needs: [{ orderSku: sku, sku, quantity: 1 }] },
    ),
  ).toThrow(/reservado/);
  expect(() => apply({ action: 'count', lot: state.lots[0].code, quantity: 3, document: 'inv' })).toThrow(
    /reservado/,
  );
  apply({ action: 'cancelTransfer', sku, document: 'cancelamento' });
  expect(state.products[0].transit).toBeUndefined();
  apply({ ...start, document: 'reserva-2' });
  const confirm: Command = { ...start, action: 'transfer', document: 'comprovante', confirmed: true };
  expect(() => apply({ ...confirm, deposit: 3 })).toThrow(/reserva/);
  apply(confirm);
  expect(state.lots[0]).toMatchObject({ cost: 5, remaining: 10, deposit: 2, owner: 'local' });
  expect(state.products[0].transit).toBeUndefined();
  apply({ action: 'count', lot: state.lots[0].code, quantity: 9, document: 'inv' });
  expect(onHand(state.lots, sku)).toBe(9);
});
it('processa o componente compartilhado e o SKU avulso por volume sem consumo duplo', () => {
  const { apply, state } = fixture();
  apply({ action: 'receive', origin: 'opening', sku, quantity: 10, physical: 10, document: 'A' });
  const needs = [
    { sku, orderSku: 'KIT', quantity: 4 },
    { sku, orderSku: sku, quantity: 1 },
  ];
  const pick: Command = {
    action: 'pick',
    order: '1',
    scans: [
      { code: sku, quantity: 4, volume: 1 },
      { code: state.lots[0].code, quantity: 1, volume: 2 },
    ],
  };
  expect(() => apply({ ...pick, scans: [{ code: sku, quantity: 6 }] }, { needs })).toThrow(/excedente/);
  const event = apply(pick, { needs });
  expect(event.lines.filter((l) => l.volume === 1).reduce((n, l) => n + l.quantity, 0)).toBe(4);
  expect(event.totalCost).toBe(25);
  expect(onHand(state.lots, sku)).toBe(5);
});
