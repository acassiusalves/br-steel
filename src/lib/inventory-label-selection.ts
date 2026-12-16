type InventoryItemLabelMode = 'unit' | 'row';
export type InventoryLabelMode = InventoryItemLabelMode | 'product';
export const INVENTORY_LABEL_LIMIT = 500;
export const inventoryLabelQuantity = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 12 });

export type InventoryLabelCode = { kind: 'internal' | 'serial' | 'sku' | 'ean'; value: string };
interface InventoryLabelFields {
  name: string;
  sku: string | null;
  serial?: string | null;
  legacyCode?: string | null;
  lot?: string | null;
  lotCreatedAt?: string | null;
  condition?: string;
  warehouseName?: string;
  sourceLabel: string;
}
export interface InventoryLabelPrint extends InventoryLabelFields {
  ean?: string;
  quantityLabel: string;
  code: InventoryLabelCode;
}
interface InventoryLabelRecordFields extends InventoryLabelFields {
  key: string;
  recordId: string;
  productId: string;
  warehouseId: string | null;
  quantity: number;
  eans: string[];
  locationLotId?: string | null;
}
export type InventoryLabelRecord = InventoryLabelRecordFields & { source: 'bling' | 'local' };
export type InventoryLabelProduct = {
  id: string;
  name: string;
  sku: string | null;
  eans: string[];
  source: 'local' | 'bling';
};
export type InventoryLabelPick = { record: InventoryLabelRecord; copies: number };
export type InventoryLabelNotice = {
  key: string;
  name: string;
  warehouseName: string;
  sourceLabel: string;
  reason: string;
  /** Lotes do Bling com saldo que ficaram fora da impressão por este motivo. */
  recordIds?: string[];
};

export type InventoryLabelScope = {
  records: InventoryLabelRecord[];
  products: InventoryLabelProduct[];
  notices: InventoryLabelNotice[];
};

export class InventoryLabelStockChanged extends Error {
  constructor(record?: InventoryLabelRecord) {
    super(
      record
        ? `O estoque mudou desde a seleção: ${record.name}${record.serial ? ` (SN ${record.serial})` : ''} · ${record.warehouseName}. Abra as etiquetas novamente e revise os itens.`
        : 'O estoque mudou desde a seleção. Abra as etiquetas novamente e revise os itens.',
    );
    this.name = 'InventoryLabelStockChanged';
  }
}

export function maxInventoryLabelCopies(record: InventoryLabelRecord, mode: InventoryItemLabelMode): number {
  if (!(record.quantity > 0)) return 0;
  if (record.serial) return record.quantity >= 1 ? 1 : 0;
  if (mode === 'row') return 1;

  return Math.floor(record.quantity);
}

export function chooseInventoryLabelCopies(
  picks: readonly InventoryLabelPick[],
  mode: InventoryItemLabelMode,
): InventoryLabelPick[] {
  return picks.map(({ record }) => {
    const copies = maxInventoryLabelCopies(record, mode);
    if (copies < 1)
      throw new Error('Não é possível gerar etiquetas por unidade para todos os registros selecionados.');
    return { record, copies };
  });
}

export function inventoryLabelPrintFields(
  record: InventoryLabelRecord,
  mode: InventoryItemLabelMode,
  ean?: string,
) {
  return {
    name: record.name,
    sku: record.sku,
    serial: record.serial,
    lot: record.lot,
    condition: record.condition,
    warehouseName: record.warehouseName,
    sourceLabel: record.sourceLabel,
    legacyCode: record.legacyCode,
    ean,
    quantityLabel: `Qtd. ${inventoryLabelQuantity.format(mode === 'unit' || record.serial ? 1 : record.quantity)}`,
    ...(record.lotCreatedAt ? { lotCreatedAt: record.lotCreatedAt } : {}),
  };
}

export function getSelectedInventoryLabelEan(
  record: { eans: readonly string[]; productId?: string; id?: string },
  selectedEans: Readonly<Record<string, string>>,
): string | undefined {
  const selected = selectedEans[record.productId ?? record.id ?? ''];
  return record.eans.includes(selected) ? selected : record.eans[0];
}
