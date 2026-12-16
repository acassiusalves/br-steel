// Código de barras Code 128 (PNG em data URL) no navegador, para o PDF da ficha do pedido.
// Cópia de src/lib/danfe-barcode-browser.ts do sistema novo: bwip-js/browser por import
// dinâmico — o pacote só é baixado quando alguém imprime uma ficha em PDF.

type BwipToCanvas = (canvas: HTMLCanvasElement, options: Record<string, unknown>) => void;

export async function browserBarcodePng(text: string, opts?: { height?: number; scale?: number }): Promise<string> {
  const mod = (await import('bwip-js/browser')) as unknown as {
    toCanvas?: BwipToCanvas;
    default?: { toCanvas?: BwipToCanvas };
  };
  const toCanvas = mod.toCanvas ?? mod.default?.toCanvas;
  if (!toCanvas) throw new Error('bwip-js/browser sem toCanvas.');
  const canvas = document.createElement('canvas');
  toCanvas(canvas, {
    bcid: 'code128',
    text,
    scale: opts?.scale ?? 3,
    height: opts?.height ?? 11,
    includetext: false,
  });
  return canvas.toDataURL('image/png');
}

export type LinearBarcodeSymbology = 'code128' | 'ean8' | 'upca' | 'ean13' | 'itf14';

/** Alternância entre barras e espaços, em módulos. Permite desenhar barras vetoriais no PDF. */
export async function browserBarcodeModules(text: string, bcid: LinearBarcodeSymbology): Promise<readonly number[]> {
  const { default: bwip } = await import('bwip-js/browser');
  const [symbol] = bwip.raw({ bcid, text });
  if (!symbol || !('sbs' in symbol) || !symbol.sbs.length
    || symbol.sbs.some(width => !Number.isFinite(width) || width <= 0)) {
    throw new Error('A geração do código de barras não retornou um símbolo válido.');
  }
  return symbol.sbs;
}
