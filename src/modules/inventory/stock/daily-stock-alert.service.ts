import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ForbiddenException } from '@/common/exceptions/business.exception';
import { MailService } from '@/infrastructure/mail/mail.service';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import {
  buildDailyStockAlertEmail,
  type DailyStockCategoryRow,
  type DailyStockReportData,
  type DailyStockStoreTotal,
} from './daily-stock-alert.template';
import {
  DEFAULT_DAILY_ALERT_TIME,
  DEFAULT_DAILY_ALERT_TIMEZONE,
  classifyDailyStockStatus,
  formatReportTimestamp,
  isValidTriggerTime,
  localDateAndTime,
  safeTimezone,
} from './daily-stock-alert.util';
import {
  SUPPLY_CHAIN_EDIT_PERMISSION_CODES,
  clampBufferPercent,
  mmqAlertThreshold,
  resolveBufferPercent,
} from './mmq-alert.util';

const SEND_ATTEMPTS = 3;

interface AuthorizedRecipient {
  userId: bigint;
  email: string;
  name: string | null;
}

@Injectable()
export class DailyStockAlertService {
  private readonly logger = new Logger(DailyStockAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async getUserEmailPreview(companyIdStr: string, userIdStr: string) {
    const companyId = BigInt(companyIdStr);
    const userId = BigInt(userIdStr);

    const [recipients, scheduleRow] = await Promise.all([
      this.findAuthorizedRecipients(companyId),
      this.prisma.dailyStockAlertSchedule.findUnique({
        where: { companyId_userId: { companyId, userId } },
      }),
    ]);

    const me = recipients.find((r) => r.userId === userId);
    const timezone = safeTimezone(scheduleRow?.timezone);
    const triggerTime = scheduleRow?.triggerTime ?? DEFAULT_DAILY_ALERT_TIME;
    const enabled = scheduleRow?.enabled ?? true;

    const { report, email } = await this.buildCompanyReport(companyId, timezone);

    return {
      authorized: Boolean(me),
      recipientEmail: me?.email ?? null,
      authorizedRecipients: recipients.map((r) => ({ email: r.email, name: r.name })),
      schedule: {
        triggerTime,
        timezone,
        enabled,
      },
      subject: email.subject,
      html: email.html,
      report,
    };
  }

  async triggerNowForAuthorizedUser(companyIdStr: string, userIdStr: string) {
    const companyId = BigInt(companyIdStr);
    const userId = BigInt(userIdStr);

    const [recipients, scheduleRow] = await Promise.all([
      this.findAuthorizedRecipients(companyId),
      this.prisma.dailyStockAlertSchedule.findUnique({
        where: { companyId_userId: { companyId, userId } },
      }),
    ]);

    const me = recipients.find((r) => r.userId === userId);
    if (!me) {
      throw new ForbiddenException('Only authorized stock alert recipients can trigger the daily email');
    }

    const timezone = safeTimezone(scheduleRow?.timezone);
    const { report, email } = await this.buildCompanyReport(companyId, timezone);

    let sent = 0;
    let stub = 0;
    let failed = 0;
    const results: Array<{ email: string; status: 'SENT' | 'STUB' | 'FAILED'; error?: string }> = [];

    for (const recipient of recipients) {
      const outcome = await this.sendWithRetry(recipient.email, email);
      if (outcome.status === 'SENT') sent += 1;
      else if (outcome.status === 'STUB') stub += 1;
      else failed += 1;
      results.push({ email: recipient.email, status: outcome.status, error: outcome.error });
    }

    return {
      subject: email.subject,
      reportDate: report.reportDate,
      sent,
      stub,
      failed,
      totalRecipients: recipients.length,
      results,
    };
  }

  async updateUserSchedule(
    companyIdStr: string,
    userIdStr: string,
    input: { triggerTime: string; timezone?: string; enabled?: boolean },
  ) {
    const companyId = BigInt(companyIdStr);
    const userId = BigInt(userIdStr);

    const recipients = await this.findAuthorizedRecipients(companyId);
    const me = recipients.find((r) => r.userId === userId);
    if (!me) {
      throw new ForbiddenException('Only authorized stock alert recipients can edit their trigger time');
    }

    const triggerTime = input.triggerTime.trim();
    if (!isValidTriggerTime(triggerTime)) {
      throw new BadRequestException('Trigger time must be in 24-hour HH:mm format');
    }
    const timezone = safeTimezone(input.timezone);
    const enabled = input.enabled ?? true;

    const saved = await this.prisma.dailyStockAlertSchedule.upsert({
      where: { companyId_userId: { companyId, userId } },
      create: { companyId, userId, triggerTime, timezone, enabled },
      update: { triggerTime, timezone, enabled },
    });

    return {
      triggerTime: saved.triggerTime,
      timezone: saved.timezone,
      enabled: saved.enabled,
    };
  }

  async buildCompanyReport(
    companyId: bigint,
    timeZone = DEFAULT_DAILY_ALERT_TIMEZONE,
    now = new Date(),
  ): Promise<{ report: DailyStockReportData; email: { subject: string; text: string; html: string } }> {
    const tz = safeTimezone(timeZone);
    const { date: reportDate } = localDateAndTime(now, tz);

    const [company, settings, warehouses, balances, placeSettings] = await Promise.all([
      this.prisma.company.findUnique({
        where: { companyId },
        select: { name: true },
      }),
      this.prisma.companyItemSettings.findUnique({
        where: { companyId },
        select: { mmqAlertBufferPercent: true },
      }),
      this.prisma.warehouse.findMany({
        where: { companyId, deletedAt: null, isActive: true },
        select: {
          warehouseId: true,
          name: true,
          branch: { select: { name: true } },
          storeCategory: { select: { name: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.stockBalance.findMany({
        where: { companyId },
        select: {
          itemId: true,
          warehouseId: true,
          quantity: true,
          item: {
            select: {
              itemGroup: true,
              itemGroupRef: { select: { name: true } },
              storeCategory: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.itemWarehouseStock.findMany({
        where: { companyId },
        select: {
          itemId: true,
          warehouseId: true,
          minimumQty: true,
          mmqAlertBufferPercent: true,
          item: {
            select: {
              itemGroup: true,
              itemGroupRef: { select: { name: true } },
              storeCategory: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const companyBuffer = clampBufferPercent(settings?.mmqAlertBufferPercent);
    const warehouseMap = new Map(warehouses.map((w) => [w.warehouseId.toString(), w]));

    // Aggregate on-hand quantity per (itemId, warehouseId) so each material in a store is counted once.
    const stockByItemStore = new Map<
      string,
      { itemId: bigint; warehouseId: bigint; quantity: Prisma.Decimal; category: string }
    >();

    const resolveCategory = (
      item: {
        itemGroup: string | null;
        itemGroupRef: { name: string } | null;
        storeCategory: { name: string } | null;
      } | null,
      warehouseCategory?: string | null,
    ) =>
      item?.itemGroupRef?.name?.trim() ||
      item?.itemGroup?.trim() ||
      item?.storeCategory?.name?.trim() ||
      warehouseCategory?.trim() ||
      'Uncategorized';

    for (const row of balances) {
      const wh = warehouseMap.get(row.warehouseId.toString());
      if (!wh) continue;
      const key = `${row.itemId}:${row.warehouseId}`;
      const existing = stockByItemStore.get(key);
      if (existing) {
        existing.quantity = existing.quantity.add(row.quantity);
      } else {
        stockByItemStore.set(key, {
          itemId: row.itemId,
          warehouseId: row.warehouseId,
          quantity: new Prisma.Decimal(row.quantity),
          category: resolveCategory(row.item, wh.storeCategory?.name),
        });
      }
    }

    const settingByItemStore = new Map<
      string,
      { minimumQty: Prisma.Decimal | null; mmqAlertBufferPercent: Prisma.Decimal | null }
    >();
    for (const row of placeSettings) {
      const wh = warehouseMap.get(row.warehouseId.toString());
      if (!wh) continue;
      const key = `${row.itemId}:${row.warehouseId}`;
      settingByItemStore.set(key, {
        minimumQty: row.minimumQty,
        mmqAlertBufferPercent: row.mmqAlertBufferPercent,
      });
      // Include materials that have a minimum configured in a store even if no balance row exists yet (qty = 0).
      if (row.minimumQty != null && row.minimumQty.gt(0) && !stockByItemStore.has(key)) {
        stockByItemStore.set(key, {
          itemId: row.itemId,
          warehouseId: row.warehouseId,
          quantity: new Prisma.Decimal(0),
          category: resolveCategory(row.item, wh.storeCategory?.name),
        });
      }
    }

    const categoryBuckets = new Map<string, DailyStockCategoryRow>();
    const storeBuckets = new Map<string, DailyStockStoreTotal>();

    for (const [key, entry] of stockByItemStore.entries()) {
      const wh = warehouseMap.get(entry.warehouseId.toString());
      if (!wh) continue;
      const place = settingByItemStore.get(key);
      const minimum = place?.minimumQty ?? null;
      const bufferPercent = resolveBufferPercent(place?.mmqAlertBufferPercent, companyBuffer);
      const threshold =
        minimum != null && minimum.gt(0) ? mmqAlertThreshold(minimum, bufferPercent) : null;

      const status = classifyDailyStockStatus(entry.quantity, minimum, threshold);
      if (status === 'NORMAL') continue;

      const location = wh.name;
      const branch = wh.branch?.name?.trim() || '—';
      const catKey = `${location}||${entry.category}||${branch}`;
      const storeKey = `${location}||${branch}`;

      const catRow = categoryBuckets.get(catKey) ?? {
        location,
        category: entry.category,
        branch,
        reachedBuffer: 0,
        reachedMinimum: 0,
        belowMinimum: 0,
        zeroStock: 0,
        totalAffected: 0,
      };
      const storeRow = storeBuckets.get(storeKey) ?? {
        location,
        branch,
        reachedBuffer: 0,
        reachedMinimum: 0,
        belowMinimum: 0,
        zeroStock: 0,
        totalAffected: 0,
      };

      if (status === 'REACHED_BUFFER') {
        catRow.reachedBuffer += 1;
        storeRow.reachedBuffer += 1;
      } else if (status === 'REACHED_MINIMUM') {
        catRow.reachedMinimum += 1;
        storeRow.reachedMinimum += 1;
      } else if (status === 'BELOW_MINIMUM') {
        catRow.belowMinimum += 1;
        storeRow.belowMinimum += 1;
      } else if (status === 'ZERO_STOCK') {
        catRow.zeroStock += 1;
        storeRow.zeroStock += 1;
      }
      catRow.totalAffected += 1;
      storeRow.totalAffected += 1;

      categoryBuckets.set(catKey, catRow);
      storeBuckets.set(storeKey, storeRow);
    }

    const rows = [...categoryBuckets.values()].sort(
      (a, b) =>
        a.location.localeCompare(b.location) ||
        a.category.localeCompare(b.category) ||
        a.branch.localeCompare(b.branch),
    );
    const storeTotals = [...storeBuckets.values()].sort(
      (a, b) => a.location.localeCompare(b.location) || a.branch.localeCompare(b.branch),
    );

    const grandTotal = storeTotals.reduce(
      (acc, s) => ({
        reachedBuffer: acc.reachedBuffer + s.reachedBuffer,
        reachedMinimum: acc.reachedMinimum + s.reachedMinimum,
        belowMinimum: acc.belowMinimum + s.belowMinimum,
        zeroStock: acc.zeroStock + s.zeroStock,
        totalAffected: acc.totalAffected + s.totalAffected,
      }),
      { reachedBuffer: 0, reachedMinimum: 0, belowMinimum: 0, zeroStock: 0, totalAffected: 0 },
    );

    const report: DailyStockReportData = {
      companyName: company?.name?.trim() || 'Company',
      reportDate,
      generatedAtLabel: formatReportTimestamp(now, tz),
      timezone: tz,
      rows,
      storeTotals,
      grandTotal,
    };

    return { report, email: buildDailyStockAlertEmail(report) };
  }

  /** Called every minute by the scheduler. Sends each authorized user one email per day at their trigger time. */
  async runScheduledDispatches(now = new Date()): Promise<{ sent: number; failed: number; skipped: number }> {
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    const companies = await this.prisma.company.findMany({
      where: { deletedAt: null, status: 'active' },
      select: { companyId: true },
    });

    for (const company of companies) {
      try {
        const recipients = await this.findAuthorizedRecipients(company.companyId);
        if (recipients.length === 0) continue;

        const schedules = await this.prisma.dailyStockAlertSchedule.findMany({
          where: {
            companyId: company.companyId,
            userId: { in: recipients.map((r) => r.userId) },
          },
        });
        const scheduleByUser = new Map(schedules.map((s) => [s.userId.toString(), s]));

        // Cache generated report per timezone within this tick so all recipients in the same timezone get the exact same snapshot.
        const reportCache = new Map<
          string,
          { report: DailyStockReportData; email: { subject: string; text: string; html: string } }
        >();

        for (const recipient of recipients) {
          const sched = scheduleByUser.get(recipient.userId.toString());
          const enabled = sched?.enabled ?? true;
          if (!enabled) {
            skipped += 1;
            continue;
          }
          const triggerTime = sched?.triggerTime ?? DEFAULT_DAILY_ALERT_TIME;
          const timezone = safeTimezone(sched?.timezone);
          const { date: reportDate, time: localTime } = localDateAndTime(now, timezone);

          if (localTime < triggerTime) {
            skipped += 1;
            continue;
          }

          const claimed = await this.claimDailyDispatch(
            company.companyId,
            recipient.userId,
            reportDate,
            triggerTime,
            recipient.email,
          );
          if (!claimed) {
            skipped += 1;
            continue;
          }

          try {
            let built = reportCache.get(timezone);
            if (!built) {
              built = await this.buildCompanyReport(company.companyId, timezone, now);
              reportCache.set(timezone, built);
            }

            const outcome = await this.sendWithRetry(recipient.email, built.email);
            await this.prisma.dailyStockAlertDispatch.update({
              where: { id: claimed.id },
              data: {
                subject: built.email.subject.slice(0, 500),
                status: outcome.status,
                attemptCount: outcome.attempt,
                errorText: outcome.error ? outcome.error.slice(0, 500) : null,
                sentAt: outcome.status === 'SENT' ? new Date() : null,
              },
            });

            if (outcome.status === 'SENT' || outcome.status === 'STUB') sent += 1;
            else failed += 1;
          } catch (err) {
            failed += 1;
            const errorText = err instanceof Error ? err.message : String(err);
            await this.prisma.dailyStockAlertDispatch.update({
              where: { id: claimed.id },
              data: { status: 'FAILED', errorText: errorText.slice(0, 500) },
            });
          }
        }
      } catch (err) {
        this.logger.error(
          `Daily stock alert failed for company ${company.companyId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return { sent, failed, skipped };
  }

  private async claimDailyDispatch(
    companyId: bigint,
    userId: bigint,
    reportDate: string,
    triggerTime: string,
    toEmail: string,
  ): Promise<{ id: bigint } | null> {
    try {
      const created = await this.prisma.dailyStockAlertDispatch.create({
        data: {
          companyId,
          userId,
          reportDate,
          triggerTime,
          toEmail,
          subject: `Daily Store-Wise Material Stock Alert | ${reportDate}`,
          status: 'CLAIMED',
          attemptCount: 0,
        },
        select: { id: true },
      });
      return created;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
  }

  private async sendWithRetry(
    to: string,
    message: { subject: string; text: string; html: string },
  ): Promise<{ status: 'SENT' | 'FAILED' | 'STUB'; attempt: number; error?: string }> {
    let error = 'Email was not sent';
    for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.mail.sendMail({
          to,
          subject: message.subject,
          text: message.text,
          html: message.html,
        });
        if (result.sent) return { status: 'SENT', attempt };
        if (result.stub) {
          this.logger.warn(`Mail is not configured. Daily stock alert recorded without sending: ${message.subject}`);
          return { status: 'STUB', attempt };
        }
        error = 'Mail is not configured on the server';
        break;
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
        this.logger.error(`Daily stock alert send attempt ${attempt} to ${to} failed: ${error}`);
      }
    }
    return { status: 'FAILED', attempt: SEND_ATTEMPTS, error };
  }

  private async findAuthorizedRecipients(companyId: bigint): Promise<AuthorizedRecipient[]> {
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
      select: { userId: true, email: true, displayName: true, username: true },
    });

    const seen = new Set<string>();
    const recipients: AuthorizedRecipient[] = [];
    for (const u of users) {
      const email = u.email?.trim();
      if (!email) continue;
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      recipients.push({
        userId: u.userId,
        email,
        name: u.displayName?.trim() || u.username?.trim() || null,
      });
    }
    return recipients;
  }
}
