import type { InternalLabelField } from './internal-label-templates';

export const INTERNAL_LABEL_SAFE_MARGIN_MM = 2;

export function fitInternalLabelFieldToPrintArea(field: InternalLabelField, width: number, height: number): InternalLabelField {
  const margin = INTERNAL_LABEL_SAFE_MARGIN_MM;
  const nextWidth = Math.min(width - 2 * margin, field.width);
  const nextHeight = Math.min(height - 2 * margin, field.height);
  return { ...field, width: nextWidth, height: nextHeight,
    x: Math.min(Math.max(margin, field.x), width - margin - nextWidth),
    y: Math.min(Math.max(margin, field.y), height - margin - nextHeight) };
}

export function fitInternalLabelTemplateToPrintArea<T extends { width: number; height: number; fields: InternalLabelField[] }>(template: T): T {
  return { ...template, fields: template.fields.map(field => {
    // Entradas inválidas continuam sendo recusadas pelo resolvedor, sem reparação silenciosa.
    if (![field.x, field.y, field.width, field.height].every(Number.isFinite) || field.x < 0 || field.y < 0
      || field.width <= 0 || field.height <= 0 || field.x + field.width > template.width + 1e-9
      || field.y + field.height > template.height + 1e-9) return field;
    return fitInternalLabelFieldToPrintArea(field, template.width, template.height);
  }) };
}
