import { Prisma } from '@prisma/client';
import {
  SUPPLY_CHAIN_EDIT_PERMISSION_CODES,
  formatAlertQty,
  isAtOrBelowMmqAlert,
  mmqAlertDecision,
  mmqAlertThreshold,
  receivesMmqStockAlert,
  resolveBufferPercent,
} from './mmq-alert.util';
import { buildLowStockAlertEmail } from './mmq-alert.template';

const q = (value: string | number) => new Prisma.Decimal(value);

describe('MMQ alert threshold', () => {
  const minimum = q(10);

  it.each([
    [100, false],
    [50, false],
    [20, false],
    [14, false],
    [13, true],
    [10, true],
    [9, true],
    [8, true],
    [5, true],
  ])('current %s with minimum 10 is low=%s', (current, low) => {
    expect(isAtOrBelowMmqAlert(q(current), minimum, 25)).toBe(low);
  });

  it('rounds 10 + 25% up from 12.5 to 13', () => {
    expect(mmqAlertThreshold(minimum, 25).toString()).toBe('13');
    expect(formatAlertQty(mmqAlertThreshold(minimum, 25))).toBe('13');
  });

  it('uses the saved buffer instead of a fixed 25%', () => {
    expect(mmqAlertThreshold(minimum, 0).toString()).toBe('10');
    expect(mmqAlertThreshold(minimum, 10).toString()).toBe('11');
    expect(isAtOrBelowMmqAlert(q(11), minimum, 10)).toBe(true);
    expect(isAtOrBelowMmqAlert(q(12), minimum, 10)).toBe(false);
  });

  it('uses the store buffer when one is saved, otherwise the company default', () => {
    expect(resolveBufferPercent(10, 25)).toBe(10);
    expect(resolveBufferPercent(null, 15)).toBe(15);
    expect(resolveBufferPercent(undefined, null)).toBe(25);
  });

  it('does not alert when minimum is missing or zero', () => {
    expect(isAtOrBelowMmqAlert(q(0), null, 25)).toBe(false);
    expect(isAtOrBelowMmqAlert(q(0), q(0), 25)).toBe(false);
  });
});

describe('MMQ alert episode', () => {
  it('sends on the crossing and stays quiet while stock remains below', () => {
    expect(mmqAlertDecision(true, 'NONE')).toBe('notify');
    expect(mmqAlertDecision(true, 'OPEN')).toBe('none');
    expect(mmqAlertDecision(true, 'RESOLVED')).toBe('notify');
  });

  it('resets only after stock is replenished above the threshold', () => {
    expect(mmqAlertDecision(false, 'OPEN')).toBe('resolve');
    expect(mmqAlertDecision(false, 'RESOLVED')).toBe('none');
    expect(mmqAlertDecision(false, 'NONE')).toBe('none');
  });
});

describe('MMQ alert recipients', () => {
  it('includes admins and supply-chain edit, and excludes everyone else', () => {
    expect(receivesMmqStockAlert({ admin: true, permissionCodes: [] })).toBe(true);
    expect(receivesMmqStockAlert({ admin: false, permissionCodes: ['items:edit'] })).toBe(true);
    expect(receivesMmqStockAlert({ admin: false, permissionCodes: ['supply-chain:edit'] })).toBe(true);
    expect(receivesMmqStockAlert({ admin: false, permissionCodes: ['inventory_stock:view'] })).toBe(false);
    expect(receivesMmqStockAlert({ admin: false, permissionCodes: ['mmq:edit', 'mmq:delete'] })).toBe(false);
    expect(SUPPLY_CHAIN_EDIT_PERMISSION_CODES).toContain('items:edit');
    expect(SUPPLY_CHAIN_EDIT_PERMISSION_CODES).not.toContain('mmq:edit');
  });
});

describe('low stock email', () => {
  it('fills the template from the stock row and keeps the subject format', () => {
    const mail = buildLowStockAlertEmail({
      partNumber: 'ANACAX00001',
      partName: 'Cable <red>',
      siteName: 'Chennai',
      storeName: 'Electrical Store',
      binName: 'A1-01',
      currentQuantity: '13',
      minimumQuantity: '10',
      alertThreshold: '13',
      uom: 'Nos',
    });
    expect(mail.subject).toBe('⚠️ Low Stock Alert | ANACAX00001 | Cable <red> | Chennai');
    expect(mail.html).toContain('ANACAX00001');
    expect(mail.html).toContain('Cable &lt;red&gt;');
    expect(mail.html).not.toContain('ELEC-1001');
    expect(mail.html).not.toContain('10 + 2.5 = 12.5');
    expect(mail.html).not.toContain('Alert Configuration');
    expect(mail.html).toContain('>13<');
    expect(mail.html).toContain('A1-01');
    expect(mail.text).toContain('Alert Threshold: 13 Nos');
    expect(mail.text).not.toContain('Calculation:');
  });
});
