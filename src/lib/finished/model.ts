import { proportionalCents, type MaterialCost } from '@/lib/pcp/material-cost';
import { z } from 'zod';
import { supplyTags } from './classification';
const text = z.string().trim().min(1).max(150);
const qty = z.number().int().positive().max(1000000);
const digit = z.number().int().positive().safe();
const sku = text;
const owner = z.enum(['bling', 'local']);
const lot = text;
export const command = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('classify'),
    items: z.array(z.object({
      id: digit, sku, tags: z.array(z.enum(supplyTags)).min(1).max(supplyTags.length).optional(),
    }).strict()).min(1).max(500),
    value: z.enum(['product', 'semi', 'supply', 'unknown']),
  }).strict(),
  z
    .object({
      action: z.literal('configure'),
      sku,
      owner,
      deposit: digit,
      blingId: digit.optional(),
      name: text,
      gtin: z
        .string()
        .regex(/^\d{8,14}$/)
        .optional(),
      group: text.optional(),
      kind: z.enum(['final', 'virtual']),
      confirmed: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal('receive'),
      sku,
      origin: z.enum(['opening', 'production', 'external']),
      op: z.string().uuid().optional(),
      document: text,
      quantity: qty,
      serial: text.optional(),
      cost: z.number().positive().max(99999999).optional(),
      physical: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z.object({ action: z.literal('send'), lot, confirmation: text }).strict(),
  z.object({ action: z.literal('resolve'), lot, confirmed: z.boolean(), document: text }).strict(),
  z
    .object({
      action: z.literal('pick'),
      revision: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      order: z.string().regex(/^[1-9]\d{0,18}$/),
      scans: z
        .array(z.object({ code: text, quantity: qty, volume: qty.optional() }).strict())
        .min(1)
        .max(2000),
    })
    .strict(),
  z.object({ action: z.literal('undo'), event: text, reason: text }).strict(),
  z.object({ action: z.literal('return'), event: text, lot, quantity: qty, document: text }).strict(),
  z.object({ action: z.literal('count'), lot, quantity: qty.or(z.literal(0)), document: text }).strict(),
  z.object({ action: z.literal('startTransfer'), sku, deposit: digit, owner, document: text }).strict(),
  z.object({ action: z.literal('cancelTransfer'), sku, document: text }).strict(),
  z
    .object({
      action: z.literal('transfer'),
      sku,
      deposit: digit,
      owner,
      document: text,
      confirmed: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal('print'),
      lot,
      copies: qty.max(500),
      additional: z
        .array(z.object({ lot, copies: qty.max(500) }).strict())
        .max(499)
        .optional(),
      layout: z.enum(['thermal', 'a4']),
      reprint: z.boolean(),
    })
    .strict(),
]);
export type Command = z.infer<typeof command>;
export type Product = Omit<Extract<Command, { action: 'configure' }>, 'action' | 'confirmed'> & {
  account: string;
  semiAccount?: string;
  transit?: { owner: 'local' | 'bling'; deposit: number };
  parts?: { sku: string; quantity: number }[];
};
export type Lot = {
  sku: string;
  code: string;
  op?: string;
  opNumber?: number;
  automatic?: boolean;
  origin: 'opening' | 'production' | 'external';
  document: string;
  serial?: string;
  quantity: number;
  remaining: number;
  status: 'active' | 'pending' | 'void';
  created: string;
  cost?: number;
  basis?: 'manual' | 'bling' | 'production';
  costing?: MaterialCost;
  lotCents?: number;
  deposit: number;
  owner: Product['owner'];
  account: string;
  blingId?: number;
  proof?: string;
  sentAt?: string;
};
export type Allocation = {
  sku: string;
  lot: string;
  quantity: number;
  owner: Product['owner'];
  deposit: number;
  volume?: number;
  orderSku?: string;
  lineId?: string;
  productId?: number;
  kit?: boolean;
  unitCost?: number;
  lineCents?: number;
};
export type Movement = {
  id: string;
  action: Command['action'] | 'order' | 'consume';
  classification?: import('./classification').Classification;
  saleRevision?: string;
  orderEvent?: import('./orders').OrderEvent;
  actor: string;
  at: string;
  note: string;
  order?: string;
  ref?: string;
  lines: Allocation[];
  sku?: string;
  document?: string;
  totalCost?: number;
};
export type State = { products: Product[]; lots: Lot[]; events: Movement[] };
export type Production = {
  costing?: MaterialCost;
  id: string;
  number: number;
  losses?: number;
  sku: string;
  quantity: number;
  open: boolean;
};
export type Needed = {
  sku: string;
  quantity: number;
  orderSku: string;
  lineId?: string;
  productId?: number;
  alias?: boolean;
  kit?: boolean;
};
export type Balance = { physical: number | null; virtual: number | null; asOf: string };
export type CatalogItem = {
  excludedFromInventory?: boolean;
  savedClassification?: import('./classification').ItemClass;
  unit?: string;
  classification?: import('./classification').ItemClass;
  status?: string;
  ambiguous?: boolean;
  unkeyed?: boolean;
  factory?: boolean;
  locations?: { id: number; name: string; physical: number | null; virtual: number | null }[];
  sku: string;
  id: number;
  name: string;
  gtin?: string;
  source?: string;
  physicalAsOf?: string | null;
  format?: string;
  active: boolean;
  conflict: boolean;
  physical: number | null;
  virtual: number | null;
  asOf: string;
  min?: number;
  max?: number;
  cost?: number;
};
export type Overview = State & {
  preview?: { orders: string[]; deposit: number };
  canSend: boolean;
  balances: { sku: string; balance: Balance }[];
  ops: Production[];
  admin: boolean;
  manage: boolean;
  canPick: boolean;
  canReceive: boolean;
  catalog: CatalogItem[];
  sheets: { sku: string; code: string; steps: number }[];
  warnings: string[];
  version: number;
  ledger: boolean;
  sales: { sku: string; quantity: number }[];
};
export const actionNames: Record<Movement['action'], string> = {
  classify: 'Classificação',
  consume: 'Consumo em OP',
  order: 'Pedidos',
  startTransfer: 'Reserva de transferência',
  cancelTransfer: 'Cancelamento de transferência',
  send: 'Envio ao Bling',
  configure: 'Cadastro',
  receive: 'Entrada',
  resolve: 'Conciliação',
  pick: 'Picking',
  undo: 'Estorno',
  return: 'Devolução',
  count: 'Inventário',
  transfer: 'Transferência',
  print: 'Impressão',
};
// Uma etiqueta pode acompanhar o acabado até a conferência, sem autorizar o picking.
export function canPrintLot(lot: Lot) {
  return lot.remaining > 0 && (lot.status === 'active' || (lot.status === 'pending' && lot.automatic === true));
}

export function onHand(lots: Lot[], sku: string) {
  return lots.reduce((n, l) => (l.status === 'active' && l.sku === sku ? n + l.remaining : n), 0);
}
export function outstanding(lots: Lot[], op: Production) {
  return Math.max(
    0,
    op.quantity - lots.reduce((n, l) => (l.op === op.id && l.status !== 'void' ? n + l.quantity : n), 0),
  );
}
export function lotValueCents(lot: Lot, quantity = lot.remaining) {
  if (lot.lotCents !== undefined) return proportionalCents(lot.lotCents, quantity, lot.quantity);
  return lot.cost == null ? undefined : Math.round(lot.cost * 100) * quantity;
}
export function average(lots: Lot[], sku: string) {
  const rows = lots.filter((l) => l.sku === sku && l.status === 'active' && l.cost != null);
  return rows.length
    ? rows.reduce((n, l) => n + lotValueCents(l, l.quantity)! / 100, 0) / rows.reduce((n, l) => n + l.quantity, 0)
    : undefined;
}
export function matchScan(code: string, products: Product[], lots: Lot[], needs: Needed[] = []) {
  const exact = lots.filter((l) => l.status === 'active' && (l.code === code || l.serial === code));
  const matches = products.filter((p) => p.sku === code || p.gtin === code);
  const aliases = new Set(needs.filter((n) => n.alias && n.orderSku === code).map((n) => n.sku));
  if (aliases.size) {
    if (
      aliases.size !== 1 ||
      exact.length ||
      matches.length ||
      lots.some((l) => l.code === code || l.serial === code)
    )
      return null;
    const sku = [...aliases][0];
    return products.some((p) => p.sku === sku && !p.semiAccount) ? { sku, lot: undefined } : null;
  }
  if (exact.length + matches.length !== 1) return null;
  const sku = exact[0]?.sku ?? matches[0].sku;
  if (products.some(p => p.sku === sku && p.semiAccount)) return null;
  return { sku, lot: exact[0]?.code };
}
