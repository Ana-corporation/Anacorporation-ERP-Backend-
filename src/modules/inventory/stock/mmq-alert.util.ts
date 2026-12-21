import { Prisma } from '@prisma/client';
import { SUPPLY_CHAIN_RESOURCES } from '@/common/constants/permissions.constant';

/** Added to minimum quantity before the low-stock email. Company settings can override this. */
export const DEFAULT_MMQ_ALERT_BUFFER_PERCENT = 25;

/** Legacy module edit, plus Edit on each Supply Chain resource. MMQ edit is not included. */
export const SUPPLY_CHAIN_EDIT_PERMISSION_CODES = [
  'supply-chain:edit',
  ...SUPPLY_CHAIN_RESOURCES.map((resource) => `${resource.resource}:edit`),
] as const;

const SUPPLY_CHAIN_EDIT = new Set<string>(SUPPLY_CHAIN_EDIT_PERMISSION_CODES);

export type MmqAlertEpisode = 'NONE' | 'OPEN' | 'RESOLVED';

export function clampBufferPercent(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value == null || value === '') return DEFAULT_MMQ_ALERT_BUFFER_PERCENT;
  const percent = Number(value);
  if (!Number.isFinite(percent)) return DEFAULT_MMQ_ALERT_BUFFER_PERCENT;
  return Math.min(100, Math.max(0, percent));
}

/** Store buffer when set; otherwise the company default. */
export function resolveBufferPercent(
  rowValue: Prisma.Decimal | number | string | null | undefined,
  companyValue: Prisma.Decimal | number | string | null | undefined,
): number {
  if (rowValue == null || rowValue === '') return clampBufferPercent(companyValue);
  return clampBufferPercent(rowValue);
}

export function formatAlertQty(value: Prisma.Decimal | number | string): string {
  const fixed = new Prisma.Decimal(value).toFixed(6);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

/**
 * Alert threshold = ceil(minimum × (1 + buffer%)).
 * Minimum 10 and buffer 25% → 12.5, rounded up to 13.
 */
export function mmqAlertBreakdown(minimum: Prisma.Decimal, bufferPercent: number) {
  const scaled = minimum.mul(new Prisma.Decimal(100).add(bufferPercent)).div(100);
  return {
    bufferAmount: scaled.minus(minimum),
    raw: scaled,
    threshold: scaled.ceil(),
  };
}

export function mmqAlertThreshold(minimum: Prisma.Decimal, bufferPercent: number): Prisma.Decimal {
  return mmqAlertBreakdown(minimum, bufferPercent).threshold;
}

/** True when a minimum is set and current quantity is at or below the rounded threshold. */
export function isAtOrBelowMmqAlert(
  current: Prisma.Decimal,
  minimum: Prisma.Decimal | null | undefined,
  bufferPercent: number,
): boolean {
  if (minimum == null || minimum.lte(0)) return false;
  return current.lte(mmqAlertThreshold(minimum, bufferPercent));
}

/**
 * OPEN means this episode already sent. A new email waits until stock rises above the
 * threshold (RESOLVED / NONE) and then falls to it again.
 */
export function mmqAlertDecision(low: boolean, episode: MmqAlertEpisode): 'notify' | 'resolve' | 'none' {
  if (!low) return episode === 'OPEN' ? 'resolve' : 'none';
  return episode === 'OPEN' ? 'none' : 'notify';
}

/** Company admins, and anyone whose role can edit Supply Chain. One person is still one recipient. */
export function receivesMmqStockAlert(input: { admin: boolean; permissionCodes: readonly string[] }): boolean {
  if (input.admin) return true;
  return input.permissionCodes.some((code) => SUPPLY_CHAIN_EDIT.has(code));
}
