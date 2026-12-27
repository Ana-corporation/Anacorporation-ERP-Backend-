import { Prisma } from '@prisma/client';
import { D, fail } from '@/modules/purchase/orders/purchase.util';
import { SALES_ERROR } from './sales.constants';

type Num = Prisma.Decimal | string | number;

export interface PricingInput {
  quantity: Num;
  unitPrice: Num;
  discountType: string;
  discountValue: Num;
  taxPct: Num;
}

const round = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** The only place line and document amounts are calculated. Every amount is rounded to 2 decimals per line. */
export function priceLine(line: PricingInput, lineNo = 1) {
  const grossAmount = round(D(line.quantity).mul(D(line.unitPrice)));
  const discountAmount = round(
    line.discountType === 'PERCENT' ? grossAmount.mul(D(line.discountValue)).div(100) : D(line.discountValue),
  );
  if (discountAmount.greaterThan(grossAmount)) {
    fail(`Line ${lineNo}: the discount is more than the line value`, SALES_ERROR.DISCOUNT_INVALID);
  }
  const taxableAmount = grossAmount.sub(discountAmount);
  const taxAmount = round(taxableAmount.mul(D(line.taxPct)).div(100));
  return { grossAmount, discountAmount, taxableAmount, taxAmount, lineTotal: taxableAmount.add(taxAmount) };
}

/** Freight and other charges are added after tax. */
export function priceDocument<T extends PricingInput>(lines: T[], freight: Num = 0, other: Num = 0) {
  const priced = lines.map((line, index) => ({ line, amounts: priceLine(line, index + 1) }));
  const sum = (key: 'grossAmount' | 'discountAmount' | 'taxableAmount' | 'taxAmount') =>
    priced.reduce((total, row) => total.add(row.amounts[key]), D(0));
  const taxableTotal = sum('taxableAmount');
  const taxTotal = sum('taxAmount');
  const freightAmount = round(D(freight));
  const otherCharges = round(D(other));
  return {
    lines: priced,
    totals: {
      subtotal: sum('grossAmount'),
      discountTotal: sum('discountAmount'),
      taxableTotal,
      taxTotal,
      freightAmount,
      otherCharges,
      grandTotal: taxableTotal.add(taxTotal).add(freightAmount).add(otherCharges),
    },
  };
}

export interface ComparableLine extends PricingInput {
  lineNo: number;
  itemId: bigint;
  itemCode: string;
  itemName: string;
  specification: string | null;
}

export interface ComparisonRow {
  field: string;
  label: string;
  lineNo: number | null;
  before: string;
  after: string;
  same: boolean;
}

const text = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');
const plain = (value: Num) => D(value).toFixed();
const discount = (line: PricingInput) =>
  D(line.discountValue).isZero() ? '0' : `${plain(line.discountValue)}${line.discountType === 'PERCENT' ? '%' : ''}`;

export function compareText(field: string, label: string, before: string | null, after: string | null, lineNo: number | null = null): ComparisonRow {
  const a = text(before);
  const b = text(after);
  return { field, label, lineNo, before: a, after: b, same: a.toLowerCase() === b.toLowerCase() };
}

/** Field-by-field rows for one pair of lines. A missing side reports one row that differs. */
export function compareLine(before: ComparableLine | null, after: ComparableLine | null): ComparisonRow[] {
  const lineNo = (after ?? before)!.lineNo;
  if (!before || !after) {
    const name = `${(after ?? before)!.itemCode} ${(after ?? before)!.itemName}`;
    return [{ field: 'item', label: 'Item', lineNo, before: before ? name : 'Not included', after: after ? name : 'Not included', same: false }];
  }
  const num = (field: string, label: string, a: Num, b: Num): ComparisonRow => ({
    field, label, lineNo, before: plain(a), after: plain(b), same: D(a).equals(D(b)),
  });
  return [
    { field: 'item', label: 'Item', lineNo, before: `${before.itemCode} ${before.itemName}`, after: `${after.itemCode} ${after.itemName}`, same: before.itemId === after.itemId },
    compareText('specification', 'Specification', before.specification, after.specification, lineNo),
    num('quantity', 'Quantity', before.quantity, after.quantity),
    num('unitPrice', 'Unit price', before.unitPrice, after.unitPrice),
    { field: 'discount', label: 'Discount', lineNo, before: discount(before), after: discount(after), same: discount(before) === discount(after) },
    num('taxPct', 'Tax %', before.taxPct, after.taxPct),
  ];
}
