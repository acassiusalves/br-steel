import type { jsPDF } from 'jspdf';
import type { InventoryLabelCode, InventoryLabelPrint } from '@/lib/inventory-label-selection';
import { isInternalInventorySerial } from '@/lib/internal-inventory-serials';
import { validateEan } from '@/lib/print/gtin';
import { browserBarcodeModules, type LinearBarcodeSymbology } from './barcode-browser';

export type InventoryLabelLayout = 'sheet' | 'thermal';

const PADDING = 1.9;
export const INVENTORY_BARCODE_QUIET_MODULES = 10;
export const INVENTORY_BARCODE_MIN_MODULE_MM = 0.12; // Preserva a densidade dos códigos internos exatos nas medidas atuais.
const A4_COLUMNS = 3;
const A4_ROWS = 8;
const A4_GAP = 3;
const A4_MARGIN_X = 7;
const A4_MARGIN_Y = 9;
const MIN_TEXT_SIZE = 4.5;
const POINT_TO_MM = 25.4 / 72;
// Three dots at 300 dpi, six at 600 dpi, and slightly over two at 203 dpi.
const LOT_BARCODE_MODULE_MM = 0.254;
const INTERNAL_SERIAL_DOT_MM = 25.4 / 203;
const INTERNAL_SERIAL_MIN_DOTS = 2;

export function getInventoryBarcodeSymbology(code: InventoryLabelCode): LinearBarcodeSymbology {
  const { kind, value } = code;
  if (kind === 'ean') {
    const check = validateEan(value);
    if (!check.ok || !check.checkDigitOk || check.digits !== value) throw new Error('O EAN do código de barras é inválido.');
    return value.length === 8 ? 'ean8' : value.length === 12 ? 'upca' : value.length === 13 ? 'ean13' : 'itf14';
  }
  if (!/^[\x20-\x7E]+$/.test(value) || value.trim() !== value) {
    throw new Error('Um código tem caracteres que o formato não consegue imprimir sem alterações.');
  }
  if (value.length > 128) throw new Error('Um código de barras não cabe inteiro neste formato.');
  if (kind === 'internal') {
    const canonical = /^BS[0-9A-F]{14}$/.test(value);
    if (!canonical) throw new Error('O código interno da etiqueta é inválido.');
  }
  return 'code128';
}

export function inventoryLabelDisplayFields(label: Omit<InventoryLabelPrint, 'code'>): string[] {
  return [
    label.sku && `SKU ${label.sku}`,
    label.serial && `SN ${label.serial}`,
    label.legacyCode && label.legacyCode !== label.ean && `Cód. ${label.legacyCode}`,
    label.lot && `Lote ${label.lot}`,
    label.ean && `EAN ${label.ean}`,
    label.warehouseName && `Dep. ${label.warehouseName}`,
    [label.sourceLabel, label.condition, label.quantityLabel].filter(Boolean).join(' | '),
  ].filter((field): field is string => Boolean(field));
}

function writeLine(doc: jsPDF, value: string, x: number, y: number, width: number, fontSize: number) {
  doc.setFontSize(fontSize);
  const measured = doc.getTextWidth(value);
  if (measured > width) {
    const fitted = fontSize * width / measured;
    if (fitted < MIN_TEXT_SIZE) throw new Error('Um campo da etiqueta não cabe inteiro neste formato. Confira os dados ou tente outro formato.');
    doc.setFontSize(fitted);
  }
  doc.text(value, x, y);
}

function wrapField(doc: jsPDF, value: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const character of Array.from(value)) {
    if (line && doc.getTextWidth(line + character) > width) {
      lines.push(line);
      line = '';
    }
    line += character;
  }
  lines.push(line);
  return lines;
}

function writeFields(doc: jsPDF, fields: string[], x: number, firstY: number, lastY: number, width: number, lot: boolean) {
  const sizes = lot ? [14, 12, 10, 8] : [5.8, 5.4, 5, MIN_TEXT_SIZE];
  doc.setFontSize(sizes[sizes.length - 1]);
  const needsWrap = fields.map(field => doc.getTextWidth(field) > width);
  for (const fontSize of sizes) {
    doc.setFontSize(fontSize);
    const lines = fields.flatMap((field, index) => needsWrap[index] ? wrapField(doc, field, width) : [field]);
    const spacing = Math.min(lot ? 8 : 2.4, (lastY - firstY) / Math.max(1, lines.length - 1));
    if (spacing < fontSize * POINT_TO_MM) continue;
    lines.forEach((line, index) => writeLine(doc, line, x, firstY + index * spacing, width, fontSize));
    return;
  }
  throw new Error('Os campos da etiqueta não cabem inteiros neste formato. Confira os dados ou tente outro formato.');
}

function drawLabel(doc: jsPDF, label: InventoryLabelPrint, modules: readonly number[], x: number, y: number, width: number, height: number, lot: boolean) {
  const padding = lot ? 6 : PADDING;
  const contentX = x + padding;
  const contentWidth = width - 2 * padding;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(x, y, width, height, 1, 1, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  const title = label.name || 'Produto sem nome';
  let titleLines: string[] | undefined;
  for (let size = lot ? 22 : 7.2; ; size = Math.max(MIN_TEXT_SIZE, size - 0.5)) {
    doc.setFontSize(size);
    const lines: string[] = doc.splitTextToSize(title, contentWidth);
    if (lines.length <= 2 && lines.every(line => doc.getTextWidth(line) <= contentWidth + 1e-9)) {
      titleLines = lines;
      break;
    }
    if (size === MIN_TEXT_SIZE) break;
  }
  if (!titleLines) throw new Error('O nome do produto não cabe inteiro neste formato. Escolha um modelo com mais espaço para o nome.');
  doc.text(titleLines, contentX, y + (lot ? 12 : 4));

  doc.setFont('helvetica', 'normal');
  const fields = inventoryLabelDisplayFields(label);
  const captionY = y + height - (lot ? 7 : 1.3);
  const barsHeight = lot ? 12 : 5;
  const barsY = captionY - barsHeight - (lot ? 5 : 2.1);
  const firstFieldY = y + (lot ? 24 : 7.5) + (titleLines.length > 1 ? (lot ? 7 : 1.7) : 0);
  writeFields(doc, fields, contentX, firstFieldY, barsY - (lot ? 4 : 0.9), contentWidth, lot);

  const barcodeX = lot ? x : contentX;
  const barcodeWidth = lot ? width : contentWidth;
  const barsModules = modules.reduce((sum, width) => sum + width, 0);
  const moduleCount = barsModules + 2 * INVENTORY_BARCODE_QUIET_MODULES;
  const availableModuleWidth = barcodeWidth / moduleCount;
  const internalSerial = label.code.kind === 'serial' && isInternalInventorySerial(label.code.value);
  const internalSerialDots = Math.floor((availableModuleWidth + 1e-9) / INTERNAL_SERIAL_DOT_MM);
  if (internalSerial && internalSerialDots < INTERNAL_SERIAL_MIN_DOTS) {
    throw new Error(`O SN interno de ${label.sku || label.name} exige barras de pelo menos 2 pontos a 203 DPI. Escolha um formato com mais espaço.`);
  }
  if (lot && !internalSerial && (moduleCount + 1) * LOT_BARCODE_MODULE_MM > barcodeWidth) {
    throw new Error('O código não cabe na etiqueta de lotes de 100 × 150 mm com a largura mínima de barras. Use o código do lote no campo de consulta.');
  }
  if (availableModuleWidth < INVENTORY_BARCODE_MIN_MODULE_MM) {
    throw new Error(`O código de barras de ${label.sku || label.name} não cabe inteiro neste formato.`);
  }
  const moduleWidth = internalSerial ? internalSerialDots * INTERNAL_SERIAL_DOT_MM
    : lot ? LOT_BARCODE_MODULE_MM : availableModuleWidth;
  let cursor = barcodeX + INVENTORY_BARCODE_QUIET_MODULES * moduleWidth;
  if (lot) {
    const centered = (barcodeX + (barcodeWidth - barsModules * moduleWidth) / 2) / moduleWidth;
    cursor = Math.max(Math.ceil(cursor / moduleWidth), Math.floor(centered)) * moduleWidth;
  }
  doc.setFillColor(0, 0, 0);
  modules.forEach((width, i) => {
    const mm = width * moduleWidth;
    if (i % 2 === 0) doc.rect(cursor, barsY, mm, barsHeight, 'F');
    cursor += mm;
  });
  doc.setFont('helvetica', 'bold');
  writeLine(doc, label.code.value, contentX, captionY, contentWidth, lot ? 10 : 5.7);
}

export async function createInventoryLabelsPdf(labels: readonly InventoryLabelPrint[], layout: InventoryLabelLayout | 'lot'): Promise<jsPDF> {
  if (!labels.length) throw new Error('Selecione pelo menos uma etiqueta.');
  const { jsPDF } = await import('jspdf');
  const lot = layout === 'lot';
  const thermal = layout !== 'sheet';
  const format = lot ? [150, 100] : thermal ? [70, 35] : 'a4';
  const doc = new jsPDF({ orientation: thermal ? 'landscape' : 'portrait', unit: 'mm', format });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const batchSize = thermal ? 1 : A4_ROWS * A4_COLUMNS;
  const width = thermal ? pageWidth - 4 : (pageWidth - 2 * A4_MARGIN_X - (A4_COLUMNS - 1) * A4_GAP) / A4_COLUMNS;
  const height = thermal ? pageHeight - 4 : (pageHeight - 2 * A4_MARGIN_Y - (A4_ROWS - 1) * A4_GAP) / A4_ROWS;
  const generated = new Map<string, readonly number[]>();
  for (let index = 0; index < labels.length; index++) {
    const label = labels[index];
    const type = getInventoryBarcodeSymbology(label.code);
    const barcodeKey = JSON.stringify([type, label.code.value]);
    let modules = generated.get(barcodeKey);
    if (!modules) {
      try {
        modules = await browserBarcodeModules(label.code.value, type);
      } catch {
        throw new Error(`Não foi possível renderizar o código de barras de ${label.sku || label.name}.`);
      }
      generated.set(barcodeKey, modules);
    }
    if (index > 0 && index % batchSize === 0) doc.addPage();
    const position = index % batchSize;
    const x = thermal ? 2 : A4_MARGIN_X + (position % A4_COLUMNS) * (width + A4_GAP);
    const y = thermal ? 2 : A4_MARGIN_Y + Math.floor(position / A4_COLUMNS) * (height + A4_GAP);
    drawLabel(doc, label, modules, x, y, width, height, lot);
  }
  return doc;
}
