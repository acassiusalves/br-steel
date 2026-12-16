/** Internal unit identity; this is neither an EAN nor a manufacturer IMEI. */
export const INTERNAL_INVENTORY_SERIAL_LIMIT = 600;
export function isInternalInventorySerial(value: unknown): value is string {
  return typeof value === 'string' && /^U\d{8,}$/.test(value.trim().toUpperCase());
}
