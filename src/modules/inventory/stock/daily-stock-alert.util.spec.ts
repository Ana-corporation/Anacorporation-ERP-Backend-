import { Prisma } from '@prisma/client';
import { buildDailyStockAlertEmail } from './daily-stock-alert.template';
import { classifyDailyStockStatus, isValidTriggerTime } from './daily-stock-alert.util';

describe('daily-stock-alert.util', () => {
  it('classifies stock statuses mutually exclusively in strict priority order', () => {
    const min = new Prisma.Decimal(10);
    const threshold = new Prisma.Decimal(13);

    expect(classifyDailyStockStatus(new Prisma.Decimal(0), min, threshold)).toBe('ZERO_STOCK');
    expect(classifyDailyStockStatus(new Prisma.Decimal(-2), min, threshold)).toBe('ZERO_STOCK');
    expect(classifyDailyStockStatus(new Prisma.Decimal(5), min, threshold)).toBe('BELOW_MINIMUM');
    expect(classifyDailyStockStatus(new Prisma.Decimal(10), min, threshold)).toBe('REACHED_MINIMUM');
    expect(classifyDailyStockStatus(new Prisma.Decimal(11), min, threshold)).toBe('REACHED_BUFFER');
    expect(classifyDailyStockStatus(new Prisma.Decimal(13), min, threshold)).toBe('REACHED_BUFFER');
    expect(classifyDailyStockStatus(new Prisma.Decimal(14), min, threshold)).toBe('NORMAL');
    expect(classifyDailyStockStatus(new Prisma.Decimal(71), null, null)).toBe('NORMAL');
    expect(classifyDailyStockStatus(new Prisma.Decimal(0), null, null)).toBe('ZERO_STOCK');
  });

  it('validates 24-hour HH:mm trigger times', () => {
    expect(isValidTriggerTime('08:00')).toBe(true);
    expect(isValidTriggerTime('00:00')).toBe(true);
    expect(isValidTriggerTime('23:59')).toBe(true);
    expect(isValidTriggerTime('24:00')).toBe(false);
    expect(isValidTriggerTime('8:00')).toBe(false);
  });

  it('builds a consolidated HTML email with store totals and grand total', () => {
    const email = buildDailyStockAlertEmail({
      companyName: 'Ana Machinery (P) Ltd',
      reportDate: '2026-12-19',
      generatedAtLabel: '19 Dec 2026, 08:00 AM IST',
      timezone: 'Asia/Kolkata',
      rows: [
        {
          location: 'Electrical Store',
          category: 'Cables',
          branch: 'Main Branch',
          reachedBuffer: 2,
          reachedMinimum: 1,
          belowMinimum: 3,
          zeroStock: 1,
          totalAffected: 7,
        },
      ],
      storeTotals: [
        {
          location: 'Electrical Store',
          branch: 'Main Branch',
          reachedBuffer: 2,
          reachedMinimum: 1,
          belowMinimum: 3,
          zeroStock: 1,
          totalAffected: 7,
        },
      ],
      grandTotal: {
        reachedBuffer: 2,
        reachedMinimum: 1,
        belowMinimum: 3,
        zeroStock: 1,
        totalAffected: 7,
      },
    });

    expect(email.subject).toContain('Ana Machinery (P) Ltd');
    expect(email.html).toContain('Electrical Store');
    expect(email.html).toContain('Store Total — Electrical Store');
    expect(email.html).toContain('Grand Total (All Stores)');
    expect(email.html).toContain('Reached Buffer');
    expect(email.html).toContain('Below Minimum Stock');
    expect(email.html).toContain('Zero Stock');
  });
});
