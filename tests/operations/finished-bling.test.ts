import { it, expect, vi, beforeEach } from 'vitest';
import { verifiedProduct, deposits, account, catalogFromRows } from '@/server/integrations/finished-bling';
import { blingGetWithoutRefresh as get, sendFinishedEntry } from '@/server/integrations/bling';
import { lookup, overview, move } from '@/server/operations/finished';
import { salesReadRepository } from '@/server/persistence/sales';
import { finished } from '@/server/persistence/finished';
import { context } from './fixtures';

vi.mock('@/server/integrations/bling', () => ({ blingGetWithoutRefresh: vi.fn(), sendFinishedEntry: vi.fn() }));
vi.mock('@/server/operations/maintenance', () => ({ requireCoreWritesEnabled: vi.fn() }));
vi.mock('@/server/persistence/sales', () => ({ salesReadRepository: { get: vi.fn() } }));
vi.mock('@/server/persistence/finished', () => ({
  finished: {
    write: vi.fn(),
    replay: vi.fn(),
    load: vi.fn(),
    orders: vi.fn(async () => []),
    sheets: vi.fn(async () => []),
  },
}));
vi.mock('@/server/operations/stock', () => ({
  readFinishedCatalog: vi.fn(async () => ({ catalog: [], warnings: [] })),
}));
const item = { id: 7, codigo: 'K', nome: 'KIT', situacao: 'A', tipo: 'P', formato: 'E', precoCusto: 19 };
const kit = { ...item, estrutura: { tipoEstoque: 'V', componentes: [{ produto: { id: 8 }, quantidade: 2 }] } };
const product = {
  account: account(),
  sku: 'K',
  name: 'KIT',
  kind: 'virtual',
  blingId: 7,
  owner: 'bling',
  deposit: 5,
  parts: [{ sku: 'P', quantity: 2 }],
} as const;
const reader = vi.mocked(get);
beforeEach(() => {
  vi.clearAllMocks();
  reader.mockReset();
});
it('exige SKU e ID exatos, situação ativa e composição reconhecida, mesmo para um kit com custo', async () => {
  expect(catalogFromRows([item])[0].cost).toBe(19);
  expect(catalogFromRows([item, { ...item, id: 8 }])[0].cost).toBeUndefined();
  reader.mockResolvedValueOnce({ data: [item, item] });
  await expect(verifiedProduct('K', 7)).rejects.toThrow(/vínculo/);
  reader.mockResolvedValueOnce({ data: [item] }).mockResolvedValueOnce({ data: { ...kit, situacao: 'I' } });
  await expect(verifiedProduct('K', 7)).rejects.toThrow(/vínculo/);
  reader.mockResolvedValueOnce({ data: [item] }).mockResolvedValueOnce({ data: kit });
  expect((await verifiedProduct('K', 7)).kind).toBe('virtual');
  reader
    .mockResolvedValueOnce({ data: [item] })
    .mockResolvedValueOnce({ data: { ...kit, estrutura: { tipoEstoque: 'F' } } });
  expect((await verifiedProduct('K', 7)).kind).toBe('final');
});
it('separa conta e depósito e preserva saldo zero e desconhecido', async () => {
  reader.mockResolvedValueOnce({
    data: [
      {
        produto: { id: 7 },
        depositos: [
          { id: 8, saldoFisico: 4 },
          { id: 5, saldoFisico: 0 },
        ],
      },
    ],
  });
  const b = await deposits([
    { ...product, parts: [] },
    { ...product, parts: [], sku: 'outro', account: 'outra' },
  ]);
  expect(b.size).toBe(1);
  expect(b.get('K')).toMatchObject({ physical: 0, virtual: null });
});
it('rejeita cancelamento e mudança de composição e expande as quantidades do pedido', async () => {
  const state = {
    version: 0,
    events: [],
    lots: [],
    products: [product, { ...product, sku: 'P', blingId: 8, kind: 'final' }],
  };
  vi.mocked(finished.load).mockResolvedValue(state as unknown as Awaited<ReturnType<typeof finished.load>>);
  const sale = (id: number) =>
    ({ data: { id: 5, situacao: { id }, itens: [{ codigo: 'K', quantidade: 3, produto: { id: 7 } }] } }) as Awaited<
      ReturnType<typeof salesReadRepository.get>
    >;
  vi.mocked(salesReadRepository.get).mockResolvedValueOnce(sale(12)).mockResolvedValue(sale(6));
  await expect(lookup(context(), '#5')).rejects.toThrow(/cancelado/);
  reader.mockResolvedValueOnce({ data: [item] }).mockResolvedValueOnce({ data: kit });
  expect((await lookup(context(), '#5')).needs).toEqual([{ sku: 'P', quantity: 6, orderSku: 'K' }]);
  reader.mockResolvedValueOnce({ data: [item] }).mockResolvedValueOnce({
    data: { ...kit, estrutura: { tipoEstoque: 'V', componentes: [{ produto: { id: 8 }, quantidade: 1 }] } },
  });
  await expect(lookup(context(), '#5')).rejects.toThrow(/alterada/);
});
it('oculta custo, comprovante e pedidos do catálogo fora da administração', async () => {
  vi.mocked(finished.load).mockResolvedValue({
    version: 0,
    events: [],
    products: [],
    lots: [{ sku: 'P', cost: 555, basis: 'manual', document: 'privado' }],
  } as unknown as Awaited<ReturnType<typeof finished.load>>);
  const result = await overview(context('Operador'), new URLSearchParams('view=catalog'));
  expect(JSON.stringify(result)).not.toMatch(/555|privado|manual/);
});
it('revalida o saldo na finalização e aceita venda já baixada sem uma segunda saída no ERP', async () => {
  const p = { ...product, kind: 'final' as const, parts: [] };
  const state = {
    version: 1,
    events: [],
    products: [p],
    lots: [
      {
        sku: 'K',
        code: 'L1',
        quantity: 10,
        remaining: 10,
        document: 'A',
        origin: 'opening' as const,
        status: 'active' as const,
        account: account(),
        owner: 'bling' as const,
        deposit: 5,
        blingId: 7,
        created: '2026-12-14',
      },
    ],
  };
  vi.mocked(finished.load).mockResolvedValue(state);
  vi.mocked(finished.write).mockImplementation(async (_, run) => ({ event: await run(state), replayed: false }));
  vi.mocked(salesReadRepository.get).mockResolvedValue({
    data: { id: 5, situacao: { id: 6 }, itens: [{ codigo: 'K', quantidade: 3, produto: { id: 7 } }] },
  } as Awaited<ReturnType<typeof salesReadRepository.get>>);
  const request = {
    request: 'c2b10af7-a20f-4675-a9ee-ebed1834da9d',
    version: 1,
    command: { action: 'pick', order: '5', scans: [{ code: 'K', quantity: 3 }] },
  };
  const read = (saldoFisico: number) =>
    reader
      .mockResolvedValueOnce({ data: [{ produto: { id: 7 }, depositos: [{ id: 5, saldoFisico }] }] })
      .mockResolvedValueOnce({ data: [item] })
      .mockResolvedValueOnce({ data: { ...item, estrutura: { tipoEstoque: 'F' } } });
  read(2);
  await expect(move(context(), request)).rejects.toThrow(/físico/);
  expect(finished.write).not.toHaveBeenCalled();
  read(7);
  const ok = await move(context(), request);
  expect(ok.event.lines[0].quantity).toBe(3);
  expect(state.lots[0].remaining).toBe(7);
  vi.mocked(finished.replay).mockResolvedValueOnce(ok.event);
  expect((await move(context(), request)).replayed).toBe(true);
  expect(finished.write).toHaveBeenCalledTimes(1);
  expect(sendFinishedEntry).not.toHaveBeenCalled();
});
