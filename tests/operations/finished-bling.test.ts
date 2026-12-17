import { it, expect, vi, beforeEach } from 'vitest';
import { verifiedProduct, deposits, account, catalogFromRows } from '@/server/integrations/finished-bling';
import { blingGetWithoutRefresh as get, sendFinishedEntry } from '@/server/integrations/bling';
import { lookup, overview, move } from '@/server/operations/finished';
import { salesReadRepository } from '@/server/persistence/sales';
import { finished } from '@/server/persistence/finished';
import { context } from './fixtures';
import { readFinishedCatalog } from '@/server/operations/stock';
import { inventoryView } from '@/lib/finished/inventory';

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
vi.mock('@/server/operations/engineering-materials', () => ({ localSupplies: async () => [{ codigo: 'CHAPA' }] }));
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

const catalogItems = (codes: string[], firstId: number) => catalogFromRows(codes.map((codigo, i) =>
  ({ ...item, codigo, id: firstId + i, formato: codigo === 'PAI' ? 'V' : 'S' }))).map(row =>
  ({ ...row, cost: row.cost, physicalAsOf: row.asOf, source: 'bling' as const }));

const inventory = (data: Awaited<ReturnType<typeof overview>>, depot: string, classification = '') =>
  inventoryView(data, { term: '', source: '', depot, classification, onlyMissingCost: false });

it('filtra produtos e semiacabados sem lote por depósito e mantém o total da conta separado', async () => {
  const catalog = catalogItems(['GRELHA', 'TELA', 'CHAPA', 'PAI', 'LOCAL'], 81);
  catalog[0].physical = 10;
  vi.mocked(readFinishedCatalog).mockResolvedValue({ catalog, catalogAsOf: '2026-08-01T00:00:00Z', warnings: [] });
  vi.mocked(finished.load).mockResolvedValue({
    version: 1, lots: [],
    products: [{ ...product, kind: 'final', sku: 'LOCAL', owner: 'local', account: 'local', blingId: 85, parts: [] }],
    events: [{ id: 'tag', actor: 'teste', at: catalog[0].asOf, note: '', lines: [], action: 'classify',
      classification: { account: account(), value: 'semi', items: [{ id: 82, sku: 'TELA' }] } }],
  });
  reader.mockResolvedValueOnce({ data: [
    { produto: { id: 82 }, depositos: [{ id: 12, saldoFisico: 4 }] },
    { produto: { id: 81 }, depositos: [{ id: 11, saldoFisico: 10, saldoVirtual: 9 }, { id: 12, saldoFisico: 0 }] },
  ] });
  const data = await overview(context(), new URLSearchParams('view=inventory'));
  expect(inventory(data, '11').rows).toMatchObject([{ sku: 'GRELHA', physical: 10, virtual: 9 }]);
  expect(inventory(data, '12').rows).toMatchObject([{ sku: 'GRELHA', physical: 0, virtual: null }]);
  expect(inventory(data, '12', 'semi').rows).toMatchObject([{ sku: 'TELA', physical: 4 }]);
  expect(inventory(data, '').totals.quantity).toBe(10);
  const again = await overview(context(), new URLSearchParams('view=inventory'));
  expect(inventory(again, '11').totals.quantity).toBe(10);
  expect(reader).toHaveBeenCalledTimes(1);
  const url = new URL(reader.mock.calls[0][0]);
  expect(url.pathname).toBe('/Api/v3/estoques/saldos');
  expect(url.searchParams.getAll('idsProdutos[]')).toEqual(['81', '82']);
  expect(sendFinishedEntry).not.toHaveBeenCalled();
});

it('avisa sobre depósitos indisponíveis sem atribuir o saldo total a um depósito', async () => {
  const catalog = catalogItems(['ITEM'], 91);
  catalog[0].physical = 10;
  vi.mocked(readFinishedCatalog).mockResolvedValueOnce({ catalog, catalogAsOf: '2026-08-01T00:00:00Z', warnings: [] });
  vi.mocked(finished.load).mockResolvedValue({ version: 0, events: [], products: [], lots: [] });
  reader.mockRejectedValueOnce(new Error('indisponível'));
  const data = await overview(context(), new URLSearchParams('view=inventory'));
  expect(data.warnings.join(' ')).toMatch(/depósito/);
  expect(inventory(data, '').totals.quantity).toBe(10);
  expect(inventory(data, '11').rows).toEqual([]);
});

it('preserva o primeiro grupo de 50 saldos e repete a leitura incompleta sem aceitar depósitos duplicados', async () => {
  const catalog = catalogItems(Array.from({ length: 51 }, (_, i) => 'SKU-' + i), 101);
  vi.mocked(readFinishedCatalog).mockResolvedValue({ catalog, catalogAsOf: catalog[0].asOf, warnings: [] });
  vi.mocked(finished.load).mockResolvedValue({ version: 0, events: [], products: [], lots: [] });
  const first = catalog.slice(0, 50).map(({ id }) => ({ produto: { id }, depositos: [{ id: 3, saldoFisico: 1 }] }));
  const last = { produto: { id: 151 }, depositos: [{ id: 3, saldoFisico: 3 }, { id: 3, saldoFisico: 4 }] };
  reader.mockResolvedValueOnce({ data: first }).mockRejectedValueOnce(new Error('indisponível'))
    .mockResolvedValueOnce({ data: first }).mockResolvedValueOnce({ data: [last] })
    .mockResolvedValueOnce({ data: first }).mockResolvedValueOnce({ data: [{ ...last, depositos: last.depositos.slice(0, 1) }] });
  const load = () => overview(context(), new URLSearchParams('view=inventory'));
  for (const partial of [await load(), await load()]) {
    expect(partial.warnings.join(' ')).toMatch(/depósito/);
    expect(inventory(partial, '3').totals.quantity).toBe(50);
  }
  const complete = await load();
  expect(complete.warnings).toEqual([]);
  expect(inventory(complete, '3').totals.quantity).toBe(53);
  expect(reader.mock.calls.map(([url]) => new URL(url).searchParams.getAll('idsProdutos[]').length))
    .toEqual([50, 1, 50, 1, 50, 1]);
});
