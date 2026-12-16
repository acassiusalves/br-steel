// Envia o PDF ao QZ Tray local com a autorização do operador.
import type { Qz } from 'qz-tray';
const THERMAL_PRINTER_STORAGE_KEY = 'pedidos_thermal_printer_v2';
const INVENTORY_PRINTER_STORAGE_KEY = 'estoque_thermal_printer_v1';
type ThermalPrinterContext = 'orders' | 'inventory';

let qzPromise: Promise<Qz> | null = null;
let printerSearchPromise: Promise<string[]> | null = null;

async function getQz(): Promise<Qz> {
  if (!qzPromise) {
    qzPromise = import('qz-tray').then((mod) => mod.default);
  }
  return qzPromise;
}

export function getSavedThermalPrinter(context: ThermalPrinterContext = 'orders'): string | null {
  try {
    return localStorage.getItem(
      context === 'inventory' ? INVENTORY_PRINTER_STORAGE_KEY : THERMAL_PRINTER_STORAGE_KEY,
    );
  } catch {
    return null;
  }
}

export function saveThermalPrinter(printer: string, context: ThermalPrinterContext = 'orders'): void {
  try {
    localStorage.setItem(
      context === 'inventory' ? INVENTORY_PRINTER_STORAGE_KEY : THERMAL_PRINTER_STORAGE_KEY,
      printer,
    );
  } catch {
    /* ignore (localStorage indisponivel) */
  }
}

export async function ensureQzConnection(): Promise<void> {
  const qz = await getQz();
  // A permissão é solicitada diretamente pelo QZ Tray local.
  if (qz.websocket.isActive()) return;
  // Tenta as portas padrao do QZ Tray local (a lib faz o fallback de portas/host internamente).
  await qz.websocket.connect({ retries: 2, delay: 1 });
}

export function listThermalPrinters(): Promise<string[]> {
  if (!printerSearchPromise)
    printerSearchPromise = (async () => {
      const qz = await getQz();
      await ensureQzConnection();
      const found = await qz.printers.find();
      if (Array.isArray(found)) return found;
      return found ? [found] : [];
    })().finally(() => {
      printerSearchPromise = null;
    });
  return printerSearchPromise;
}

export async function printPdfToThermalPrinter(
  printer: string,
  base64: string,
  size: { width: number; height: number },
): Promise<void> {
  if (!printer.trim()) throw new Error('Escolha uma impressora térmica.');
  if (![size.width, size.height].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Medidas da etiqueta inválidas.');
  if (!base64 || !atob(base64).startsWith('%PDF-')) throw new Error('PDF da etiqueta inválido.');
  const qz = await getQz();
  await ensureQzConnection();
  // O PDF já contém sua orientação visual. LANDSCAPE no PageFormat troca os eixos do papel.
  // density usa pontos/mm com units='mm'; fallback 8 pontos/mm equivale a 203,2 DPI.
  const config = qz.configs.create(printer, {
    units: 'mm',
    size: { ...size, custom: true },
    orientation: 'portrait',
    rotation: 0,
    margins: 0,
    scaleContent: false,
    rasterize: true,
    density: 'best',
    fallbackDensity: 8,
    interpolation: 'nearest-neighbor',
    colorType: 'blackwhite',
  });
  await qz.print(config, [{ type: 'pixel', format: 'pdf', flavor: 'base64', data: base64 }]);
}
