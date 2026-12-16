export type Allocation = {
  sku: string; name: string; unit: string; ref: string; planned: number;
  source: 'bling' | 'local'; supplyId?: string; deposit: number | null;
  reserved: number; consumed: number; pendingMirror: number;
};
export type MaterialAction = 'release' | 'price' | 'consume' | 'settle' | 'undo' | 'cancel' | 'reconcile';
export type MaterialEvent = {
  action: MaterialAction; at: string; user: string; sku?: string; quantity?: number; note?: string; movement?: string; unitCost?: number;
};
export type MaterialState = {
  revision: string; phase: 'released' | 'settled' | 'returned' | 'cancelled'; committed: boolean;
  lines: Allocation[]; events: MaterialEvent[];
  pending?: { unitCost?: number; id: string; sku: string; quantity: number; user: string; note?: string };
};
export type MaterialControl = {
  id: string; number: number; sku: string; status: string; state: MaterialState | null;
  costing?: import('./material-cost').MaterialCost;
};
export type StockCommitment = { sku: string; reserved: number; pendingMirror: number; deposit: number | null };
export const precision = (n: number) => Number(n.toFixed(8));

export function commitments(states: MaterialState[]) {
  const bySku = new Map<string, StockCommitment>();
  for (const state of states) for (const line of state.lines) {
    if (!line.reserved && !line.pendingMirror) continue;
    const item = bySku.get(line.sku) ?? { sku: line.sku, deposit: line.deposit, reserved: 0, pendingMirror: 0 };
    item.reserved = precision(item.reserved + line.reserved);
    item.pendingMirror = precision(item.pendingMirror + line.pendingMirror);
    bySku.set(item.sku, item);
  }
  return bySku;
}
