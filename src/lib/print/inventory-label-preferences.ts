import type { InventoryLabelLayout } from './inventory-label';

// Escolhas da janela de etiquetas do estoque guardadas neste computador, para não refazer a cada impressão.
// A impressora fica em qz-print (estoque_thermal_printer_v1), a mesma usada pelos volumes que acompanham.
const LAYOUT_KEY = 'estoque_label_layout_v1';
const MODEL_KEY = 'estoque_label_model_v1';

type PreferenceStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

function browserStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function read(key: string, storage: PreferenceStorage | null): string | null {
  try {
    const value = storage?.getItem(key);
    return value?.trim() ? value : null;
  } catch {
    return null;
  }
}

function save(key: string, value: string, storage: PreferenceStorage | null): void {
  try {
    storage?.setItem(key, value);
  } catch {
    /* armazenamento bloqueado: a escolha vale só para esta janela */
  }
}

export function readInventoryLabelLayout(storage: PreferenceStorage | null = browserStorage()): InventoryLabelLayout | null {
  const value = read(LAYOUT_KEY, storage);
  return value === 'sheet' || value === 'thermal' ? value : null;
}

export function saveInventoryLabelLayout(layout: InventoryLabelLayout, storage: PreferenceStorage | null = browserStorage()): void {
  save(LAYOUT_KEY, layout, storage);
}

export function readInventoryLabelModel(storage: PreferenceStorage | null = browserStorage()): string | null {
  return read(MODEL_KEY, storage);
}

export function saveInventoryLabelModel(model: string, storage: PreferenceStorage | null = browserStorage()): void {
  save(MODEL_KEY, model, storage);
}

/** Abre no último modelo usado enquanto ele existir; modelo alterado ou arquivado volta ao padrão. */
export function initialInventoryLabelModel(saved: string | null, available: readonly string[], fallback: string): string {
  return saved && available.includes(saved) ? saved : fallback;
}

/** Mantém a impressora salva quando o QZ Tray a encontra; senão, pede outra e diz qual sumiu. */
export function reconcileSavedPrinter(saved: string | null, available: readonly string[]): { printer: string | null; missing: string | null } {
  if (saved && available.includes(saved)) return { printer: saved, missing: null };
  return { printer: null, missing: saved };
}
