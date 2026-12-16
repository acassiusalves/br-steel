export type InventoryLabelRef = { source: 'local' | 'bling'; recordId: string };
export type InventoryLabelStatus = InventoryLabelRef & {
  enteredAt: string | null;
  printCount: number;
  lastPrintedAt: string | null;
  /** A posição entrou depois do início do registro: sem impressão registrada significa sem etiqueta. */
  tracked: boolean;
};
export type InventoryLabelStatusMap = ReadonlyMap<string, InventoryLabelStatus>;
export type InventoryLabelPrintOutput = 'pdf' | 'thermal';
export type InventoryLabelPrintEntry = InventoryLabelRef & { copies: number };
export type InventoryLabelMark =
  | { kind: 'printed'; count: number; lastPrintedAt: string | null }
  | { kind: 'missing' }
  | { kind: 'unknown' };

/** O recorte do Estoque passa de mil posições; a leitura cobre o recorte inteiro numa chamada. */
export const INVENTORY_LABEL_STATUS_LIMIT = 5000;

export const inventoryLabelRefKey = (ref: InventoryLabelRef) => `${ref.source}:${ref.recordId}`;

export function inventoryLabelStatusMap(statuses: readonly InventoryLabelStatus[]): InventoryLabelStatusMap {
  return new Map(statuses.map(status => [inventoryLabelRefKey(status), status]));
}

export function inventoryLabelMark(status: InventoryLabelStatus | undefined): InventoryLabelMark {
  if (status && status.printCount > 0) return { kind: 'printed', count: status.printCount, lastPrintedAt: status.lastPrintedAt };
  return status?.tracked ? { kind: 'missing' } : { kind: 'unknown' };
}

export function inventoryLabelMarkFor(ref: InventoryLabelRef | null, statuses: InventoryLabelStatusMap): InventoryLabelMark {
  return inventoryLabelMark(ref ? statuses.get(inventoryLabelRefKey(ref)) : undefined);
}

function time(value: string | null | undefined): number | null {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

const momentFormat = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** "24/11 14:32", no horário de Brasília. */
export function formatInventoryLabelMoment(value: string | null | undefined): string | null {
  const at = time(value);
  if (at === null) return null;
  const parts: Record<string, string> = {};
  for (const part of momentFormat.formatToParts(at)) parts[part.type] = part.value;
  return `${parts.day}/${parts.month} ${parts.hour}:${parts.minute}`;
}

export function inventoryLabelMarkText(mark: InventoryLabelMark): string | null {
  if (mark.kind === 'unknown') return null;
  if (mark.kind === 'missing') return 'Sem etiqueta';
  const last = formatInventoryLabelMoment(mark.lastPrintedAt);
  return `Impressa ${mark.count}×${last ? ` · última ${last}` : ''}`;
}

/** Mais nova primeiro. Sem data vai para o fim; empates mantêm a ordem recebida. */
export function sortByInventoryLabelEntry<T>(
  items: readonly T[], refOf: (item: T) => InventoryLabelRef | null, statuses: InventoryLabelStatusMap,
): T[] {
  return items.map((item, index) => {
    const ref = refOf(item);
    return { item, index, at: time(ref ? statuses.get(inventoryLabelRefKey(ref))?.enteredAt : null) };
  }).sort((a, b) => {
    if (a.at !== b.at) {
      if (a.at === null) return 1;
      if (b.at === null) return -1;
      return b.at - a.at;
    }
    return a.index - b.index;
  }).map(({ item }) => item);
}

/** Só as peças marcadas "Sem etiqueta"; peça sem referência ou anterior ao registro fica de fora. */
export function withoutInventoryLabelBy<T>(
  items: readonly T[], refOf: (item: T) => InventoryLabelRef | null, statuses: InventoryLabelStatusMap,
): T[] {
  return items.filter(item => inventoryLabelMarkFor(refOf(item), statuses).kind === 'missing');
}

export function withoutInventoryLabel<T extends InventoryLabelRef>(items: readonly T[], statuses: InventoryLabelStatusMap): T[] {
  return withoutInventoryLabelBy(items, item => item, statuses);
}

/** Ao abrir pela página do lote: só as peças sem etiqueta; sem nenhuma, todas. */
export function initialInventoryLabelUnits<T extends InventoryLabelRef>(items: readonly T[], statuses: InventoryLabelStatusMap): T[] {
  const missing = withoutInventoryLabel(items, statuses);
  return missing.length ? missing : items.slice();
}

export function countPrintedInventoryLabels(items: readonly InventoryLabelRef[], statuses: InventoryLabelStatusMap): number {
  return items.filter(item => inventoryLabelMarkFor(item, statuses).kind === 'printed').length;
}

/** A posição da página do lote usa o mesmo registro da janela de etiquetas. */
