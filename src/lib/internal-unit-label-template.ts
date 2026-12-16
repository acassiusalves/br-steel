import type { InternalLabelTemplate, InternalLabelTemplateInput } from './internal-label-templates';
import { formatSaleBusinessDate } from './sale-date';

/** Disponível no aplicativo; não é uma revisão de um modelo salvo no banco. */
export const INTERNAL_UNIT_LABEL_TEMPLATE: InternalLabelTemplate = {
  id: 'builtin:inventory-unit-serial-50x30', revision: 1,
  name: 'Unidade com SN', context: 'inventory', width: 50, height: 30,
  isDefault: false, archivedAt: null, updatedAt: '2026-11-17T00:00:00.000Z',
  fields: [
    { id: 'unit-name', key: 'name', x: 2, y: 2, width: 46, height: 9, fontSize: 7.5, bold: true },
    // O campo de barras já inclui a legenda legível do SN.
    { id: 'unit-serial', key: 'barcode', barcodeSource: 'serial', x: 2, y: 12, width: 46, height: 11, fontSize: 8, bold: true },
    { id: 'unit-lot-date', key: 'lotCreatedAt', x: 2, y: 24, width: 24, height: 4, fontSize: 8, bold: false },
    { id: 'unit-lot', key: 'lot', x: 28, y: 24, width: 20, height: 4, fontSize: 8, bold: true },
  ],
};

export function isBuiltinInternalUnitLabelTemplate(template: InternalLabelTemplateInput | Pick<InternalLabelTemplate, 'id'> | null | undefined): boolean {
  return !!template && 'id' in template && template.id === INTERNAL_UNIT_LABEL_TEMPLATE.id;
}

export function assertInternalUnitLabelData(data: { serial?: string | null; lot?: string | null; lotCreatedAt?: string | null }): void {
  if (!data.serial?.trim()) throw new Error('Unidade com SN: o SN da peça é obrigatório. Confira o registro antes de imprimir.');
  if (!data.lot?.trim()) throw new Error('Unidade com SN: o lote é obrigatório. Confira o registro antes de imprimir.');
  if (!formatSaleBusinessDate(data.lotCreatedAt)) {
    throw new Error('Unidade com SN: a data canônica de criação do lote é obrigatória. Confira o lote antes de imprimir.');
  }
}
