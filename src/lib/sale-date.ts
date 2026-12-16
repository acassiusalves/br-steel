export const SALE_BUSINESS_TIME_ZONE = 'America/Sao_Paulo';
const SAO_PAULO_UTC_OFFSET_MINUTES = -180;

type DateParts = {
  year: string;
  month: string;
  day: string;
  hour?: string;
  minute?: string;
};

const dateOnlyPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const localDateTimePattern = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/;
const floatingIsoDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const explicitTimeZonePattern = /(?:Z|[+-]\d{2}:?\d{2})$/i;

function readDateLike(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (
    typeof value === 'object'
    && value !== null
    && 'toDate' in value
    && typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
}

function getDatePartsInBusinessTimeZone(date: Date): DateParts | null {
  if (Number.isNaN(date.getTime())) return null;

  // O negócio opera em São Paulo. Usar aritmética UTC-03 aqui evita depender
  // do fuso configurado no navegador/ambiente que renderiza o dashboard.
  const saoPauloDate = new Date(date.getTime() + SAO_PAULO_UTC_OFFSET_MINUTES * 60 * 1000);
  const year = String(saoPauloDate.getUTCFullYear());
  const month = String(saoPauloDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(saoPauloDate.getUTCDate()).padStart(2, '0');
  const hour = String(saoPauloDate.getUTCHours()).padStart(2, '0');
  const minute = String(saoPauloDate.getUTCMinutes()).padStart(2, '0');

  return { year, month, day, hour, minute };
}

function parseLocalDateTimeParts(text: string): DateParts | null {
  const match = text.match(localDateTimePattern);
  if (!match) return null;

  return {
    year: match[1],
    month: match[2],
    day: match[3],
    hour: match[4],
    minute: match[5],
  };
}

function toDateKey(parts: DateParts): string {
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseFloatingIsoDateTimeAsUtc(text: string): Date | null {
  if (!floatingIsoDateTimePattern.test(text) || explicitTimeZonePattern.test(text)) {
    return null;
  }

  const parsed = new Date(`${text}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateParts(parts: DateParts, includeTime: boolean, yearFormat: '2-digit' | 'numeric'): string {
  const year = yearFormat === '2-digit' ? parts.year.slice(-2) : parts.year;
  const formattedDate = `${parts.day}/${parts.month}/${year}`;

  if (!includeTime || !parts.hour || !parts.minute) {
    return formattedDate;
  }

  return `${formattedDate} ${parts.hour}:${parts.minute}`;
}

export function getDateKeyInSaleBusinessTimeZone(value: Date): string {
  const parts = getDatePartsInBusinessTimeZone(value);
  return parts ? toDateKey(parts) : '';
}

export function getSaleBusinessDateKey(value: unknown): string | null {
  if (!value) return null;

  const dateLike = readDateLike(value);
  if (dateLike) {
    return getDateKeyInSaleBusinessTimeZone(dateLike);
  }

  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;

    const dateOnlyMatch = text.match(dateOnlyPattern);
    if (dateOnlyMatch) {
      return dateOnlyMatch[0];
    }

    const floatingUtcDate = parseFloatingIsoDateTimeAsUtc(text);
    if (floatingUtcDate) {
      return getDateKeyInSaleBusinessTimeZone(floatingUtcDate);
    }

    const localParts = parseLocalDateTimeParts(text);
    if (localParts && !explicitTimeZonePattern.test(text)) {
      return toDateKey(localParts);
    }

    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return null;

    return getDateKeyInSaleBusinessTimeZone(parsed);
  }

  return null;
}

export function formatSaleBusinessDate(
  value: unknown,
  options: { includeTime?: boolean; year?: '2-digit' | 'numeric' } = {},
): string | null {
  if (!value) return null;

  const includeTime = options.includeTime ?? false;
  const yearFormat = options.year ?? 'numeric';

  const dateLike = readDateLike(value);
  if (dateLike) {
    const parts = getDatePartsInBusinessTimeZone(dateLike);
    return parts ? formatDateParts(parts, includeTime, yearFormat) : null;
  }

  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;

    const floatingUtcDate = parseFloatingIsoDateTimeAsUtc(text);
    if (floatingUtcDate) {
      const parts = getDatePartsInBusinessTimeZone(floatingUtcDate);
      return parts ? formatDateParts(parts, includeTime, yearFormat) : null;
    }

    const localParts = parseLocalDateTimeParts(text);
    if (localParts && (!explicitTimeZonePattern.test(text) || dateOnlyPattern.test(text))) {
      return formatDateParts(localParts, includeTime, yearFormat);
    }

    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return null;

    const parts = getDatePartsInBusinessTimeZone(parsed);
    return parts ? formatDateParts(parts, includeTime, yearFormat) : null;
  }

  return null;
}
