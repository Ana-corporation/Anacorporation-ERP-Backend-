import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MailService } from '@/infrastructure/mail/mail.service';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { itemInventoryUom } from './inventory-line-resolver.service';
import { buildLowStockAlertEmail } from './mmq-alert.template';
import {
  SUPPLY_CHAIN_EDIT_PERMISSION_CODES,
  clampBufferPercent,
  resolveBufferPercent,
  formatAlertQty,
  isAtOrBelowMmqAlert,
  mmqAlertBreakdown,
  mmqAlertDecision,
  type MmqAlertEpisode,
} from './mmq-alert.util';
import { StockLocationKey, stockKey } from './stock-posting.service';

const SEND_ATTEMPTS = 3;
const LOAD_CHUNK = 200;

type BalanceRow = Prisma.StockBalanceGetPayload<{
  include: {
    item: { select: { itemCode: true; description: true; inventoryJson: true } };
    warehouse: {
      select: {
        name: true;
        warehouseCode: true;
        branch: { select: { name: true } };
      };
    };
    storageBin: { select: { binCode: true; binName: true } };
  };
}>;

const BALANCE_INCLUDE = {
  item: { select: { itemCode: true, description: true, inventoryJson: true } },
  warehouse: {
    select: {
      name: true,
      warehouseCode: true,
      branch: { select: { name: true } },
    },
  },
  storageBin: { select: { binCode: true, binName: true } },
} as const;

/**
 * Sends one low-stock email per material + store + bin when quantity reaches the MMQ
 * threshold, then stays quiet until stock is replenished above it.
 * Mail failures are logged and do not roll back the stock posting.
 */
@Injectable()
export class MmqAlertService {
  private readonly logger = new Logger(MmqAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** Call after the stock transaction has committed. */
  async notifyLocations(companyId: bigint, keys: StockLocationKey[]): Promise<void> {
    const unique = new Map<string, StockLocationKey>();
    for (const key of keys) unique.set(stockKey(key), key);
    if (unique.size === 0) return;

    try {
      const companyBuffer = await this.bufferPercent(companyId);
      const rows = await this.loadBalances(companyId, [...unique.values()]);
      const places = await this.loadPlaceSettings(companyId, rows);
      let recipients: string[] | null = null;
      for (const row of rows) {
        try {
          const place = places.get(`${row.itemId}:${row.warehouseId}`);
          const minimum = place?.minimumQty ?? null;
          const bufferPercent = resolveBufferPercent(place?.mmqAlertBufferPercent, companyBuffer);
          await this.evaluate(companyId, row, minimum, bufferPercent, async () => {
            recipients ??= await this.findRecipientEmails(companyId);
            return recipients;
          });
        } catch (error) {
          this.logger.error(
            `MMQ alert failed for item ${row.itemId} warehouse ${row.warehouseId} bin ${row.binKey}: ${this.errorText(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(`MMQ alert check failed for company ${companyId}: ${this.errorText(error)}`);
    }
  }

  /** Re-check bins that have a minimum, plus any alert that is still open. */
  async notifyCompany(companyId: bigint): Promise<void> {
    const [minimums, openAlerts] = await Promise.all([
      this.prisma.itemWarehouseStock.findMany({
        where: { companyId, minimumQty: { gt: 0 } },
        select: { itemId: true, warehouseId: true },
      }),
      this.prisma.mmqStockAlert.findMany({
        where: { companyId, status: 'OPEN' },
        select: { itemId: true, warehouseId: true, storageBinId: true },
      }),
    ]);
    const places = new Map<string, { itemId: bigint; warehouseId: bigint }>();
    for (const row of minimums) places.set(`${row.itemId}:${row.warehouseId}`, row);
    for (const row of openAlerts) {
      places.set(`${row.itemId}:${row.warehouseId}`, { itemId: row.itemId, warehouseId: row.warehouseId });
    }
    if (places.size === 0) return;
    const rows = await this.prisma.stockBalance.findMany({
      where: { companyId, OR: [...places.values()] },
      select: { itemId: true, branchId: true, warehouseId: true, storageBinId: true },
    });
    await this.notifyLocations(companyId, rows);
  }

  /** Re-check every bin of one material in a store after its minimum quantity changes. */
  async notifyItemWarehouse(companyId: bigint, itemId: bigint, warehouseId: bigint): Promise<void> {
    const rows = await this.prisma.stockBalance.findMany({
      where: { companyId, itemId, warehouseId },
      select: { itemId: true, branchId: true, warehouseId: true, storageBinId: true },
    });
    await this.notifyLocations(companyId, rows);
  }

  private async evaluate(
    companyId: bigint,
    row: BalanceRow,
    minimum: Prisma.Decimal | null,
    bufferPercent: number,
    recipients: () => Promise<string[]>,
  ): Promise<boolean> {
    const current = new Prisma.Decimal(row.quantity);
    const low = isAtOrBelowMmqAlert(current, minimum, bufferPercent);
    const breakdown = minimum && minimum.gt(0) ? mmqAlertBreakdown(minimum, bufferPercent) : null;
    const claim = await this.claim(companyId, row, {
      low,
      minimum: minimum ?? new Prisma.Decimal(0),
      current,
      threshold: breakdown?.threshold ?? new Prisma.Decimal(0),
      bufferPercent,
    });
    if (claim.action !== 'notify' || !breakdown || !minimum) return false;

    const emails = await recipients();
    const content = this.emailContent(row, current, minimum, breakdown);
    const message = buildLowStockAlertEmail(content);
    if (emails.length === 0) {
      await this.recordDispatch(claim.alertId, companyId, '', message.subject, 'FAILED', 1, 'No eligible recipients');
      await this.releaseClaim(claim.alertId);
      this.logger.error(`MMQ alert for ${content.partNumber} has no admin or supply-chain edit recipients`);
      return false;
    }

    let delivered = false;
    for (const email of emails) {
      const result = await this.sendWithRetry(email, message);
      await this.recordDispatch(
        claim.alertId,
        companyId,
        email,
        message.subject,
        result.status,
        result.attempt,
        result.error,
      );
      if (result.status === 'SENT' || result.status === 'STUB') delivered = true;
    }
    if (!delivered) {
      await this.releaseClaim(claim.alertId);
      this.logger.error(`MMQ alert for ${content.partNumber} was not delivered. It will be tried again on the next stock update.`);
      return false;
    }
    await this.prisma.mmqStockAlert.update({
      where: { mmqStockAlertId: claim.alertId },
      data: { lastNotifiedAt: new Date(), updatedAt: new Date() },
    });
    return true;
  }

  private async claim(
    companyId: bigint,
    row: BalanceRow,
    snapshot: {
      low: boolean;
      minimum: Prisma.Decimal;
      current: Prisma.Decimal;
      threshold: Prisma.Decimal;
      bufferPercent: number;
    },
  ): Promise<{ action: 'notify'; alertId: bigint } | { action: 'skip' }> {
    const figures = {
      minimumQty: snapshot.minimum,
      currentQty: snapshot.current,
      alertThreshold: snapshot.threshold,
      bufferPercent: new Prisma.Decimal(snapshot.bufferPercent),
      storageBinId: row.storageBinId,
      updatedAt: new Date(),
    };
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.mmqStockAlert.findUnique({
        where: {
          companyId_itemId_warehouseId_binKey: {
            companyId,
            itemId: row.itemId,
            warehouseId: row.warehouseId,
            binKey: row.binKey,
          },
        },
      });
      const episode: MmqAlertEpisode = !existing ? 'NONE' : existing.status === 'OPEN' ? 'OPEN' : 'RESOLVED';
      const decision = mmqAlertDecision(snapshot.low, episode);
      if (decision === 'resolve' && existing) {
        await tx.mmqStockAlert.update({
          where: { mmqStockAlertId: existing.mmqStockAlertId },
          data: { ...figures, status: 'RESOLVED', resolvedAt: new Date() },
        });
        return { action: 'skip' };
      }
      if (decision !== 'notify') return { action: 'skip' };

      if (!existing) {
        try {
          const created = await tx.mmqStockAlert.create({
            data: {
              companyId,
              itemId: row.itemId,
              warehouseId: row.warehouseId,
              binKey: row.binKey,
              ...figures,
              status: 'OPEN',
              openedAt: new Date(),
            },
          });
          return { action: 'notify', alertId: created.mmqStockAlertId };
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            return { action: 'skip' };
          }
          throw error;
        }
      }

      const won = await tx.mmqStockAlert.updateMany({
        where: { mmqStockAlertId: existing.mmqStockAlertId, status: { not: 'OPEN' } },
        data: { ...figures, status: 'OPEN', openedAt: new Date(), resolvedAt: null },
      });
      if (won.count === 0) return { action: 'skip' };
      return { action: 'notify', alertId: existing.mmqStockAlertId };
    });
  }

  /** Failed delivery must not count as notified, so the next quantity update can try again. */
  private releaseClaim(alertId: bigint) {
    return this.prisma.mmqStockAlert.update({
      where: { mmqStockAlertId: alertId },
      data: { status: 'RESOLVED', resolvedAt: null, updatedAt: new Date() },
    });
  }

  private async sendWithRetry(
    to: string,
    message: { subject: string; text: string; html: string },
  ): Promise<{ status: 'SENT' | 'FAILED' | 'STUB'; attempt: number; error?: string }> {
    let error = 'Email was not sent';
    for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.mail.sendMail({ to, subject: message.subject, text: message.text, html: message.html });
        if (result.sent) return { status: 'SENT', attempt };
        if (result.stub) {
          this.logger.warn(`Mail is not configured. MMQ alert recorded without sending: ${message.subject}`);
          return { status: 'STUB', attempt };
        }
        error = 'Mail is not configured on the server';
        break;
      } catch (caught) {
        error = this.errorText(caught);
        this.logger.error(`MMQ alert send attempt ${attempt} to ${to} failed: ${error}`);
      }
    }
    return { status: 'FAILED', attempt: SEND_ATTEMPTS, error: error.slice(0, 500) };
  }

  private recordDispatch(
    alertId: bigint,
    companyId: bigint,
    toEmail: string,
    subject: string,
    status: string,
    attemptCount: number,
    errorText?: string,
  ) {
    return this.prisma.mmqStockAlertDispatch.create({
      data: {
        mmqStockAlertId: alertId,
        companyId,
        toEmail: toEmail || '—',
        subject: subject.slice(0, 500),
        status,
        attemptCount,
        errorText: errorText ? errorText.slice(0, 500) : null,
        sentAt: status === 'SENT' ? new Date() : null,
      },
    });
  }

  private async bufferPercent(companyId: bigint): Promise<number> {
    const settings = await this.prisma.companyItemSettings.findUnique({
      where: { companyId },
      select: { mmqAlertBufferPercent: true },
    });
    return clampBufferPercent(settings?.mmqAlertBufferPercent);
  }

  private async loadBalances(companyId: bigint, keys: StockLocationKey[]): Promise<BalanceRow[]> {
    const rows: BalanceRow[] = [];
    for (let i = 0; i < keys.length; i += LOAD_CHUNK) {
      const part = keys.slice(i, i + LOAD_CHUNK);
      const found = await this.prisma.stockBalance.findMany({
        where: {
          companyId,
          OR: part.map((key) => ({
            itemId: key.itemId,
            warehouseId: key.warehouseId,
            binKey: key.storageBinId ?? 0n,
          })),
        },
        include: BALANCE_INCLUDE,
      });
      rows.push(...found);
    }
    return rows;
  }

  private async loadPlaceSettings(companyId: bigint, rows: BalanceRow[]) {
    const places = new Map<string, { itemId: bigint; warehouseId: bigint }>();
    for (const row of rows) places.set(`${row.itemId}:${row.warehouseId}`, { itemId: row.itemId, warehouseId: row.warehouseId });
    const settings = new Map<string, { minimumQty: Prisma.Decimal | null; mmqAlertBufferPercent: Prisma.Decimal | null }>();
    const list = [...places.values()];
    for (let i = 0; i < list.length; i += LOAD_CHUNK) {
      const part = list.slice(i, i + LOAD_CHUNK);
      const found = await this.prisma.itemWarehouseStock.findMany({
        where: { companyId, OR: part },
        select: { itemId: true, warehouseId: true, minimumQty: true, mmqAlertBufferPercent: true },
      });
      for (const row of found) {
        settings.set(`${row.itemId}:${row.warehouseId}`, {
          minimumQty: row.minimumQty,
          mmqAlertBufferPercent: row.mmqAlertBufferPercent,
        });
      }
    }
    return settings;
  }

  private async findRecipientEmails(companyId: bigint): Promise<string[]> {
    const now = new Date();
    const editCodes = [...SUPPLY_CHAIN_EDIT_PERMISSION_CODES];
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        isLocked: false,
        companies: { some: { companyId, deletedAt: null, status: 'active' } },
        roles: {
          some: {
            companyId,
            isActive: true,
            endedAt: null,
            OR: [{ validUntil: null }, { validUntil: { gt: now } }],
            role: {
              deletedAt: null,
              OR: [
                { roleCode: 'ADMIN' },
                { systemTemplateKey: 'ADMIN' },
                {
                  rolePermissions: {
                    some: { isAllowed: true, permission: { permissionCode: { in: editCodes } } },
                  },
                },
                {
                  rolePermissionSets: {
                    some: {
                      permissionSet: {
                        deletedAt: null,
                        isActive: true,
                        permissionSetPermissions: {
                          some: { permission: { permissionCode: { in: editCodes } } },
                        },
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
      select: { email: true },
    });
    const seen = new Set<string>();
    const emails: string[] = [];
    for (const user of users) {
      const email = user.email?.trim();
      if (!email) continue;
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      emails.push(email);
    }
    return emails;
  }

  private emailContent(
    row: BalanceRow,
    current: Prisma.Decimal,
    minimum: Prisma.Decimal,
    breakdown: { threshold: Prisma.Decimal },
  ) {
    const site = row.warehouse.branch?.name?.trim() || row.warehouse.name;
    const bin = row.storageBin?.binCode?.trim() || row.storageBin?.binName?.trim() || '—';
    return {
      partNumber: row.item.itemCode,
      partName: row.item.description,
      siteName: site,
      storeName: row.warehouse.name,
      binName: bin,
      currentQuantity: formatAlertQty(current),
      minimumQuantity: formatAlertQty(minimum),
      alertThreshold: formatAlertQty(breakdown.threshold),
      uom: itemInventoryUom(row.item.inventoryJson) || 'Units',
    };
  }

  private errorText(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }
}
