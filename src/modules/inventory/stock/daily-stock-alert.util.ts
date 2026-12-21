import { Prisma } from '@prisma/client';

export const DEFAULT_DAILY_ALERT_TIME = '08:00';
export const DEFAULT_DAILY_ALERT_TIMEZONE = 'Asia/Kolkata';

export type DailyStockStatus =
  | 'ZERO_STOCK'
  | 'BELOW_MINIMUM'
  | 'REACHED_MINIMUM'
  | 'REACHED_BUFFER'
  | 'NORMAL';

/**
 * Mutually exclusive stock status classification for the daily consolidated report.
 * Evaluated in strict priority order so each material in a store is counted only once:
 * 1. Zero Stock: quantity <= 0
 * 2. Below Minimum Stock: 0 < quantity < minimum
 * 3. Reached Minimum Stock: quantity === minimum
 * 4. Reached Buffer: minimum < quantity <= alertThreshold
 * 5. Normal: otherwise (not counted as affected)
 */
export function classifyDailyStockStatus(
  quantity: Prisma.Decimal,
  minimumQty: Prisma.Decimal | null | undefined,
  alertThreshold: Prisma.Decimal | null | undefined,
): DailyStockStatus {
  if (quantity.lte(0)) return 'ZERO_STOCK';
  if (minimumQty == null || minimumQty.lte(0) || alertThreshold == null) return 'NORMAL';
  if (quantity.lt(minimumQty)) return 'BELOW_MINIMUM';
  if (quantity.eq(minimumQty)) return 'REACHED_MINIMUM';
  if (quantity.lte(alertThreshold)) return 'REACHED_BUFFER';
  return 'NORMAL';
}

export function isValidTriggerTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function safeTimezone(value?: string | null): string {
  const tz = value?.trim() || DEFAULT_DAILY_ALERT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return DEFAULT_DAILY_ALERT_TIMEZONE;
  }
}

/** Returns local YYYY-MM-DD and 24-hour HH:mm for the given timestamp and IANA timezone. */
export function localDateAndTime(now: Date, timeZone: string): { date: string; time: string } {
  const tz = safeTimezone(timeZone);
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const part = (parts: Intl.DateTimeFormatPart[], type: string) =>
    parts.find((p) => p.type === type)?.value ?? '00';

  return {
    date: `${part(dateParts, 'year')}-${part(dateParts, 'month')}-${part(dateParts, 'day')}`,
    time: `${part(timeParts, 'hour')}:${part(timeParts, 'minute')}`,
  };
}

export function formatReportTimestamp(now: Date, timeZone: string): string {
  const tz = safeTimezone(timeZone);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(now);
}
