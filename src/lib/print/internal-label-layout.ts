import type { jsPDF } from 'jspdf';
import {
  INTERNAL_LABEL_TEMPLATE_LIMITS, internalLabelBarcodeSource, internalLabelFieldLabel,
  isInternalLabelBarcode, type InternalLabelField, type InternalLabelTemplateInput,
} from '@/lib/internal-label-templates';
import type { InventoryLabelCode, InventoryLabelPrint } from '@/lib/inventory-label-selection';
import { assertInternalUnitLabelData, isBuiltinInternalUnitLabelTemplate } from '@/lib/internal-unit-label-template';
import { isInternalInventorySerial } from '@/lib/internal-inventory-serials';
import { formatSaleBusinessDate } from '@/lib/sale-date';
import { fitInternalLabelTemplateToPrintArea, INTERNAL_LABEL_SAFE_MARGIN_MM } from '@/lib/internal-label-print-area';
import { browserBarcodeModules } from './barcode-browser';
import {
  getInventoryBarcodeSymbology, INVENTORY_BARCODE_MIN_MODULE_MM, INVENTORY_BARCODE_QUIET_MODULES, type InventoryLabelLayout,
} from './inventory-label';

type Box = Pick<InternalLabelField, 'x' | 'y' | 'width' | 'height'>;
type TextLine = { value: string; x: number; baseline: number; width: number; fontSizeMm: number };
type Block = { field: InternalLabelField; text: TextLine[]; bars: Box[] };
export type InternalLabelLayoutResult = { blocks: Block[]; issues: { fieldId: string; message: string }[] };
export type InternalLabelLayoutOptions = { fitBarcodes?: boolean };
export type InternalLabelPreviewData = Omit<InventoryLabelPrint, 'code'> & { code?: InventoryLabelCode };

const POINT_TO_MM = 25.4 / 72;
const MIN_FONT = INTERNAL_LABEL_TEMPLATE_LIMITS.minFontSize;
const QUIET = INVENTORY_BARCODE_QUIET_MODULES;
const MIN_BAR_HEIGHT_MM = 4;
const MIN_MODULE_MM = Math.max(INVENTORY_BARCODE_MIN_MODULE_MM, 25.4 / 203);
const INTERNAL_SERIAL_DOT_MM = 25.4 / 203;
const INTERNAL_SERIAL_MIN_DOTS = 2;
const CAPTION_GAP_MM = 0.5;
const A4_GAP = 3;
const A4_MARGIN_X = 7;
const A4_MARGIN_Y = 9;
// Helvetica in jsPDF uses WinAnsi. Reject unsupported characters in both outputs before drawing.
const UNSUPPORTED_TEXT = /[^\u0020-\u007e\u00a0-\u00ac\u00ae-\u00ffŒœŠšŸŽžƒˆ˜–—‘’‚“”„†‡•…‰‹›€™]/;

function barcodeValue(field: InternalLabelField, data: InternalLabelPreviewData): InventoryLabelCode | undefined {
  const source = internalLabelBarcodeSource(field);
  if (source === 'code') return data.code;
  const values = {
    sku: data.sku, serial: data.serial, ean: data.ean, lot: data.lot,
  };
  const value = values[source];
  return value ? { kind: source === 'ean' ? 'ean' : 'sku', value } : undefined;
}

function textValue(field: InternalLabelField, data: InternalLabelPreviewData) {
  switch (field.key) {
    case 'name': return data.name;
    case 'sku': return data.sku ? `SKU ${data.sku}` : null;
    case 'serial': return data.serial ? `SN ${data.serial}` : null;
    case 'ean': return data.ean ? `EAN ${data.ean}` : null;
    case 'lot': return data.lot ? `Lote ${data.lot}` : null;
    case 'lotCreatedAt': return formatSaleBusinessDate(data.lotCreatedAt);
    case 'warehouse': return data.warehouseName ? `Dep. ${data.warehouseName}` : null;
    case 'source': return data.sourceLabel;
    case 'condition': return data.condition;
    case 'quantity': return data.quantityLabel.startsWith('Qtd. ') ? data.quantityLabel : null;
    default: return null;
  }
}

function singleLine(doc: jsPDF, value: string, x: number, y: number, width: number, height: number, fontSize: number): TextLine | undefined {
  const size = Math.min(fontSize, height / POINT_TO_MM);
  doc.setFontSize(size);
  const measured = doc.getTextWidth(value);
  const fitted = measured > width ? size * width / measured : size;
  if (fitted < MIN_FONT) return;
  doc.setFontSize(fitted);
  const fontSizeMm = fitted * POINT_TO_MM;
  return { value, x, baseline: y + fontSizeMm * 0.82, width: doc.getTextWidth(value), fontSizeMm };
}

// Product names wrap at words. Other fields must carry every character, including identifier separators.
function wrapExact(doc: jsPDF, value: string, width: number) {
  const lines: string[] = [];
  let line = '';
  for (const character of value) {
    if (doc.getTextWidth(line + character) > width) {
      if (!line) return [];
      lines.push(line);
      line = character;
      if (doc.getTextWidth(character) > width) return [];
    } else line += character;
  }
  if (line) lines.push(line);
  return lines;
}

function wrapText(doc: jsPDF, field: InternalLabelField, value: string): TextLine[] | undefined {
  const isName = field.key === 'name';
  const entireLine = singleLine(doc, value, field.x, field.y, field.width, field.height, field.fontSize);
  if (entireLine && (!isName || entireLine.fontSizeMm === field.fontSize * POINT_TO_MM)) return [entireLine];

  const fontSizes: number[] = [field.fontSize];
  for (let font = field.fontSize - 0.5; font > MIN_FONT; font -= 0.5) fontSizes.push(font);
  if (field.fontSize > MIN_FONT) fontSizes.push(MIN_FONT);
  for (const font of fontSizes) {
    const fontSizeMm = font * POINT_TO_MM;
    const spacing = 1.16 * fontSizeMm;
    const maxLines = Math.floor((field.height - fontSizeMm + 1e-9) / spacing) + 1;
    if (maxLines < 1) continue;
    doc.setFontSize(font);
    const rows: string[] = isName ? doc.splitTextToSize(value, field.width) : wrapExact(doc, value, field.width);
    if (!rows.length || rows.some(row => doc.getTextWidth(row) > field.width + 1e-9)) continue;
    // Preserve o final do nome, que pode conter a cor e o tamanho da variante.
    if (rows.length > maxLines) continue;
    return rows.map((value, index) => ({
      value, x: field.x, baseline: field.y + fontSizeMm * 0.82 + index * spacing, width: doc.getTextWidth(value), fontSizeMm,
    }));
  }
  return entireLine ? [entireLine] : undefined;
}

function covers(a: Box, b: Box) {
  return a.x + a.width > b.x && b.x + b.width > a.x && a.y + a.height > b.y && b.y + b.height > a.y;
}

const textBox = (line: TextLine): Box => ({
  x: line.x, y: line.baseline - line.fontSizeMm * 0.82, width: line.width, height: line.fontSizeMm,
});

/** Só expande para a direita/baixo, dentro do papel e sem ocupar outra caixa. */
function fitBarcodeField(field: InternalLabelField, template: InternalLabelTemplateInput, activeFields: readonly InternalLabelField[], minWidth: number, minHeight: number) {
  const others = activeFields.filter(other => other.id !== field.id);
  let fitted = field;
  if (field.width < minWidth) {
    let right = template.width - INTERNAL_LABEL_SAFE_MARGIN_MM;
    const finalHeight = Math.max(field.height, minHeight);
    for (const other of others) if (other.y < field.y + finalHeight && other.y + other.height > field.y
      && other.x >= field.x + field.width - 1e-9) right = Math.min(right, other.x);
    const width = right - field.x;
    if (width < minWidth) return field;
    fitted = { ...fitted, width: minWidth };
  }
  if (fitted.height < minHeight) {
    let bottom = template.height - INTERNAL_LABEL_SAFE_MARGIN_MM;
    for (const other of others) if (other.x < fitted.x + fitted.width && other.x + other.width > fitted.x
      && other.y >= fitted.y + fitted.height - 1e-9) bottom = Math.min(bottom, other.y);
    if (bottom - fitted.y < minHeight) return field;
    fitted = { ...fitted, height: minHeight };
  }
  return fitted !== field && others.some(other => covers(fitted, other)) ? field : fitted;
}

function makeResolver(doc: jsPDF) {
  const symbols = new Map<string, Promise<readonly number[]>>();
  return async (template: InternalLabelTemplateInput, data: InternalLabelPreviewData, options: InternalLabelLayoutOptions = {}): Promise<InternalLabelLayoutResult> => {
    template = fitInternalLabelTemplateToPrintArea(template);
    const result: InternalLabelLayoutResult = { blocks: [], issues: [] };
    if (isBuiltinInternalUnitLabelTemplate(template)) {
      try {
        assertInternalUnitLabelData(data);
      } catch (failure) {
        result.issues.push({ fieldId: 'unit-required-data', message: failure instanceof Error ? failure.message : 'Confira o SN, o lote e a data de criação do lote.' });
        return result;
      }
    }
    const activeFields = template.fields.filter(field => isInternalLabelBarcode(field) ? barcodeValue(field, data) : textValue(field, data));
    for (const savedField of template.fields) {
      let field = savedField;
      const label = internalLabelFieldLabel(field);
      const issue = (message: string) => result.issues.push({ fieldId: field.id, message: `${label}: ${message}` });
      if (!label || ![field.x, field.y, field.width, field.height, field.fontSize].every(Number.isFinite)
        || field.x < 0 || field.y < 0 || field.width <= 0 || field.height <= 0
        || field.x + field.width > template.width + 1e-9 || field.y + field.height > template.height + 1e-9) {
        issue('mantenha o campo dentro da etiqueta.');
        continue;
      }

      doc.setFont('helvetica', field.bold ? 'bold' : 'normal');
      if (isInternalLabelBarcode(field)) {
        const code = barcodeValue(field, data);
        if (!code) continue;
        try {
          const symbology = getInventoryBarcodeSymbology(code);
          const key = JSON.stringify([symbology, code.value]);
          let raw = symbols.get(key);
          if (!raw) {
            raw = browserBarcodeModules(code.value, symbology);
            symbols.set(key, raw);
          }
          const modules = await raw;
          const moduleCount = modules.reduce((total, width) => total + width, 0) + 2 * QUIET;
          const source = internalLabelBarcodeSource(field);
          const serialSource = source === 'serial' || (source === 'code'
            && (code.kind === 'serial' || (code.kind === 'internal' && code.value === data.serial)));
          const internalSerial = serialSource && isInternalInventorySerial(code.value);
          const minimumModule = internalSerial ? INTERNAL_SERIAL_MIN_DOTS * INTERNAL_SERIAL_DOT_MM : MIN_MODULE_MM;
          doc.setFontSize(MIN_FONT);
          const minimumWidth = Math.ceil(Math.max(moduleCount * minimumModule, doc.getTextWidth(code.value)) * 100) / 100;
          const minimumHeight = Math.ceil((MIN_BAR_HEIGHT_MM + CAPTION_GAP_MM + MIN_FONT * POINT_TO_MM) * 100) / 100;
          if (options.fitBarcodes) field = fitBarcodeField(field, template, activeFields, minimumWidth, minimumHeight);
          // Somente o namespace interno exige módulos inteiros de pelo menos dois pontos a 203 DPI.
          // A quantização preserva os códigos de fabricante e os modelos existentes.
          const moduleWidth = internalSerial
            ? Math.floor((field.width + 1e-9) / moduleCount / INTERNAL_SERIAL_DOT_MM) * INTERNAL_SERIAL_DOT_MM
            : field.width / moduleCount;
          const caption = singleLine(doc, code.value, field.x, 0, field.width, field.height - MIN_BAR_HEIGHT_MM - CAPTION_GAP_MM, field.fontSize);
          if (!caption || moduleWidth < minimumModule - 1e-9) {
            const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
            issue(`${internalSerial ? 'o SN interno exige barras de pelo menos 2 pontos a 203 DPI; ' : ''}o código inteiro precisa de mais espaço (mínimo ${number.format(minimumWidth)} × ${number.format(minimumHeight)} mm). Aumente a largura ou a altura do campo.`);
            continue;
          }
          const barHeight = field.height - caption.fontSizeMm - CAPTION_GAP_MM;
          const bars: Box[] = [];
          let x = field.x + QUIET * moduleWidth;
          modules.forEach((width, index) => {
            const mm = width * moduleWidth;
            if (index % 2 === 0) bars.push({ x, y: field.y, width: mm, height: barHeight });
            x += mm;
          });
          caption.baseline += field.y + barHeight + CAPTION_GAP_MM;
          result.blocks.push({ field, text: [caption], bars });
        } catch (error) {
          issue(error instanceof Error ? error.message : 'Não foi possível gerar as barras.');
        }
      } else {
        const value = textValue(field, data);
        if (!value) continue;
        if (UNSUPPORTED_TEXT.test(value)) {
          issue('o campo tem caracteres que a impressão não consegue preservar.');
          continue;
        }
        const text = wrapText(doc, field, value);
        if (!text) {
          issue('o texto inteiro não cabe. Aumente a largura, a altura ou reduza a fonte.');
          continue;
        }
        result.blocks.push({ field, text, bars: [] });
      }
    }
    // Protect the entire barcode block, including quiet areas and the human-readable value.
    for (const block of result.blocks) if (block.bars.length) {
      const other = result.blocks.find(other => other !== block && (other.bars.length ? covers(block.field, other.field)
        : other.text.some(line => covers(block.field, {
          x: line.x, y: line.baseline - line.fontSizeMm * 0.82, width: line.width, height: line.fontSizeMm,
        }))));
      if (other) result.issues.push({
        fieldId: block.field.id,
        message: `${internalLabelFieldLabel(other.field)} se sobrepõe a ${internalLabelFieldLabel(block.field).toLowerCase()}. Afaste os campos.`,
      });
    }
    // A margem pode aproximar caixas antigas: textos também precisam continuar separados.
    for (let index = 0; index < result.blocks.length; index++) {
      const block = result.blocks[index];
      if (block.bars.length) continue;
      const other = result.blocks.slice(index + 1).find(other => !other.bars.length
        && block.text.some(line => other.text.some(next => covers(textBox(line), textBox(next)))));
      if (other) result.issues.push({ fieldId: block.field.id,
        message: `${internalLabelFieldLabel(block.field)} se sobrepõe a ${internalLabelFieldLabel(other.field).toLowerCase()}. Afaste os campos dentro da margem segura.` });
    }
    return result;
  };
}

export async function resolveInternalLabelLayout(template: InternalLabelTemplateInput, data: InternalLabelPreviewData, options: InternalLabelLayoutOptions = {}) {
  const { jsPDF } = await import('jspdf');
  return makeResolver(new jsPDF({ unit: 'mm' }))(template, data, options);
}

export async function createInternalLabelsPdf(
  labels: readonly InventoryLabelPrint[], template: InternalLabelTemplateInput, layout: InventoryLabelLayout,
  options: InternalLabelLayoutOptions = {},
): Promise<jsPDF> {
  if (!labels.length) throw new Error('Selecione pelo menos uma etiqueta.');
  const { jsPDF } = await import('jspdf');
  const thermal = layout === 'thermal';
  const doc = new jsPDF({
    orientation: thermal && template.width > template.height ? 'landscape' : 'portrait',
    unit: 'mm',
    format: thermal ? [template.width, template.height] : 'a4',
  });
  const columns = thermal ? 1 : Math.floor((210 - 2 * A4_MARGIN_X + A4_GAP) / (template.width + A4_GAP));
  const rows = thermal ? 1 : Math.floor((297 - 2 * A4_MARGIN_Y + A4_GAP) / (template.height + A4_GAP));
  if (columns < 1 || rows < 1) throw new Error('O tamanho do modelo não cabe em uma folha A4.');
  const perPage = columns * rows;
  const resolve = makeResolver(new jsPDF({ unit: 'mm' }));
  for (let index = 0; index < labels.length; index++) {
    const label = labels[index];
    const { blocks, issues } = await resolve(template, label, options);
    if (issues.length) throw new Error(`${label.sku || label.name} — ${issues[0].message}`);
    if (!blocks.length) throw new Error(`${label.sku || label.name} — nenhum campo do modelo tem dados para imprimir.`);
    if (index && index % perPage === 0) doc.addPage();
    const position = index % perPage;
    const x = thermal ? 0 : A4_MARGIN_X + (position % columns) * (template.width + A4_GAP);
    const y = thermal ? 0 : A4_MARGIN_Y + Math.floor(position / columns) * (template.height + A4_GAP);
    if (!thermal) {
      // A light cut guide sits outside the template so it cannot enter a quiet zone.
      doc.setLineWidth(0.12);
      doc.setDrawColor(185, 185, 185);
      doc.rect(x - 0.2, y - 0.2, template.width + 0.4, template.height + 0.4);
    }
    doc.setTextColor(0);
    doc.setFillColor(0, 0, 0);
    for (const { field, bars, text } of blocks) {
      for (const bar of bars) doc.rect(x + bar.x, y + bar.y, bar.width, bar.height, 'F');
      doc.setFont('helvetica', field.bold ? 'bold' : 'normal');
      for (const line of text) {
        doc.setFontSize(line.fontSizeMm / POINT_TO_MM);
        doc.text(line.value, x + line.x, y + line.baseline);
      }
    }
  }
  return doc;
}
