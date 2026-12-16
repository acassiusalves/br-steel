import {
  INTERNAL_LABEL_TEMPLATE_LIMITS, isInternalLabelBarcode, type InternalLabelField,
} from './internal-label-templates';
import { INTERNAL_LABEL_SAFE_MARGIN_MM } from './internal-label-print-area';

export type InternalLabelResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number) => Math.round(value * 100) / 100;
const MIN_SIZE = 0.01;

/** Deltas em mm, sempre relativos ao início do arraste. O lado oposto permanece ancorado. */
export function resizeInternalLabelField(
  field: InternalLabelField, handle: InternalLabelResizeHandle, dx: number, dy: number,
  paper: { width: number; height: number },
): InternalLabelField {
  const margin = INTERNAL_LABEL_SAFE_MARGIN_MM;
  const left = handle.includes('w') ? clamp(field.x + dx, margin, field.x + field.width - MIN_SIZE) : field.x;
  const top = handle.includes('n') ? clamp(field.y + dy, margin, field.y + field.height - MIN_SIZE) : field.y;
  const right = handle.includes('e') ? clamp(field.x + field.width + dx, field.x + MIN_SIZE, paper.width - margin) : field.x + field.width;
  const bottom = handle.includes('s') ? clamp(field.y + field.height + dy, field.y + MIN_SIZE, paper.height - margin) : field.y + field.height;
  const x = clamp(round(left), margin, paper.width - margin - MIN_SIZE);
  const y = clamp(round(top), margin, paper.height - margin - MIN_SIZE);
  const width = clamp(round(right - x), MIN_SIZE, paper.width - margin - x);
  const height = clamp(round(bottom - y), MIN_SIZE, paper.height - margin - y);
  const fontSize = isInternalLabelBarcode(field) || (!handle.includes('n') && !handle.includes('s')) ? field.fontSize
    : clamp(round(field.fontSize * height / field.height), INTERNAL_LABEL_TEMPLATE_LIMITS.minFontSize, INTERNAL_LABEL_TEMPLATE_LIMITS.maxFontSize);
  return { ...field, x, y, width, height, fontSize };
}
