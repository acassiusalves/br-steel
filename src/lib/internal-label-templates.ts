import { z } from 'zod';

export const INTERNAL_LABEL_TEMPLATES_PATH = '/cadastro/modelos-de-etiqueta';
export const INTERNAL_LABEL_TEMPLATE_MANAGER_ROLES = ['Administrador'] as const;
export const INTERNAL_LABEL_TEMPLATE_LIMITS = {
  minWidth: 20,
  maxWidth: 196,
  minHeight: 15,
  maxHeight: 279,
  minFontSize: 4.5,
  maxFontSize: 24,
  maxFields: 24,
} as const;

const fieldKeys = z.enum([
  'name', 'sku', 'serial', 'ean', 'lot', 'warehouse',
  'source', 'condition', 'quantity', 'lotCreatedAt', 'barcode', 'eanBarcode',
]);

export type InternalLabelFieldKey = z.infer<typeof fieldKeys>;
const barcodeSources = z.enum(['code', 'sku', 'serial', 'ean', 'lot']);
export type InternalLabelBarcodeSource = z.infer<typeof barcodeSources>;

export const INTERNAL_LABEL_FIELDS: Record<InternalLabelFieldKey, string> = {
  name: 'Nome do produto',
  sku: 'SKU',
  serial: 'Número de série',
  ean: 'EAN',
  lot: 'Lote',
  lotCreatedAt: 'Data de criação do lote',
  warehouse: 'Depósito',
  source: 'Origem',
  condition: 'Condição',
  quantity: 'Quantidade',
  barcode: 'Código de barras interno',
  eanBarcode: 'Código de barras do EAN',
};

export const INTERNAL_LABEL_BARCODE_SOURCES: Record<InternalLabelBarcodeSource, string> = {
  code: 'Código interno', sku: 'SKU', serial: 'Número de série', ean: 'EAN', lot: 'Lote',
};

export function isInternalLabelBarcodeVariable(key: InternalLabelFieldKey): key is Exclude<InternalLabelBarcodeSource, 'code'> {
  return key === 'sku' || key === 'serial' || key === 'ean' || key === 'lot';
}

export const isInternalLabelBarcode = (field: Pick<InternalLabelField, 'key'>) => field.key === 'barcode' || field.key === 'eanBarcode';
export function internalLabelBarcodeSource(field: InternalLabelField): InternalLabelBarcodeSource {
  return field.key === 'eanBarcode' ? 'ean' : field.barcodeSource ?? 'code';
}
export function internalLabelFieldLabel(field: InternalLabelField): string {
  if (!isInternalLabelBarcode(field) || !field.barcodeSource || field.barcodeSource === 'code') return INTERNAL_LABEL_FIELDS[field.key];
  return `Código de barras · ${INTERNAL_LABEL_BARCODE_SOURCES[field.barcodeSource]}`;
}

const limits = INTERNAL_LABEL_TEMPLATE_LIMITS;
const labelText = z.string().trim().min(1).max(120)
  .refine((value) => !value.includes('\u0000'), 'Use texto sem caracteres nulos.');
const fieldSchema = z.object({
  id: labelText,
  key: fieldKeys,
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  fontSize: z.number().finite().min(limits.minFontSize).max(limits.maxFontSize),
  bold: z.boolean(),
  barcodeSource: barcodeSources.optional(),
});

export const internalLabelTemplateInputSchema = z.object({
  name: labelText,
  context: z.literal('inventory'),
  width: z.number().finite().min(limits.minWidth).max(limits.maxWidth),
  height: z.number().finite().min(limits.minHeight).max(limits.maxHeight),
  fields: z.array(fieldSchema).min(1).max(limits.maxFields),
}).superRefine((template, context) => {
  const fieldIds = new Set<string>();
  // Numeric input and drag positions may sum a fraction beyond the edge due to floating point rounding.
  const roundingTolerance = 1e-9;
  template.fields.forEach((field, index) => {
    if (field.barcodeSource !== undefined && field.key !== 'barcode') {
      context.addIssue({ code: 'custom', path: ['fields', index, 'barcodeSource'], message: 'Escolha a variável em um campo de código de barras.' });
    }
    if (fieldIds.has(field.id)) {
      context.addIssue({ code: 'custom', path: ['fields', index, 'id'], message: 'O identificador do campo já está em uso.' });
    }
    fieldIds.add(field.id);

    if (field.x + field.width > template.width + roundingTolerance
      || field.y + field.height > template.height + roundingTolerance) {
      context.addIssue({ code: 'custom', path: ['fields', index], message: 'O campo precisa ficar dentro da etiqueta.' });
    }
  });
});

export type InternalLabelField = {
  id: string;
  key: InternalLabelFieldKey;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  bold: boolean;
  barcodeSource?: InternalLabelBarcodeSource;
};

export type InternalLabelTemplateInput = {
  name: string;
  context: 'inventory';
  width: number;
  height: number;
  fields: InternalLabelField[];
};
export type InternalLabelTemplate = InternalLabelTemplateInput & {
  id: string;
  revision: number;
  isDefault: boolean;
  archivedAt: string | null;
  updatedAt: string;
};
