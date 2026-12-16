"use client";
import { fetchOperation, fetchAllOperationPages, subscribeOperation, notifyOperationsChanged } from '@/lib/operation-client';
import type { InventoryItem, InventoryMovement } from '@/types/inventory';
import type { SupplyRead } from '@/types/supply';
import { inventoryItem } from '@/lib/supply-stock';
export { inventoryItem };
export async function getInventory(callback: (data: InventoryItem[]) => void) {
  return subscribeOperation(() => fetchAllOperationPages<SupplyRead>('/api/operations/supplies'), response => callback(response.map(inventoryItem)), () => callback([]));
}
export async function addInventoryMovement(data: Omit<InventoryMovement, 'id' | 'createdAt'>) {
  const response = await fetchOperation<{ id: string; newStock: number }>('/api/operations/supplies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'movement', data }) });
  notifyOperationsChanged(); return response;
}
