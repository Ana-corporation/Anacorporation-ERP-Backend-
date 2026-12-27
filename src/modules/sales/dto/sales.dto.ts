import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ListQuerySchema } from '@/common/dto/pagination.dto';
import { bigintIdSchema } from '@/common/zod/common.schemas';
import {
  CUSTOMER_PO_STATUSES,
  DISCOUNT_TYPES,
  ENQUIRY_PRIORITIES,
  ENQUIRY_SOURCES,
  ENQUIRY_STATUSES,
  QUOTATION_STATUSES,
  REVISION_REASONS,
  SALES_ORDER_STATUSES,
} from '../sales.constants';

const blank = (value: unknown) => (value === '' || value === null ? undefined : value);
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const optionalId = z.preprocess(blank, bigintIdSchema.optional());
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(blank, z.enum(values as unknown as [T[number], ...T[number][]]).optional());

const date = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'Enter a valid date');
const optionalDate = z.preprocess(blank, date.optional());

const decimal = z.preprocess(
  (value) => (typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : value),
  z.string().regex(/^\d{1,12}(\.\d{1,6})?$/, 'Enter a number of 0 or more, with up to 6 decimals'),
);
const quantity = decimal.refine((value) => Number(value) > 0, 'Quantity must be greater than 0');
const percent = decimal.refine((value) => Number(value) <= 100, 'Must be 100 or less');
const amount = z.preprocess((value) => blank(value) ?? '0', decimal);
const rowVersion = z.coerce.number().int().positive();

const listQuery = ListQuerySchema.omit({ status: true }).extend({
  customerId: optionalId,
  salespersonUserId: optionalId,
  dateFrom: optionalDate,
  dateTo: optionalDate,
});

export class RowVersionDto extends createZodDto(z.object({ rowVersion })) {}
export class NoteDto extends createZodDto(z.object({ rowVersion, note: text(1000) })) {}
export class ReasonDto extends createZodDto(
  z.object({ rowVersion, reason: z.string().trim().min(3, 'Enter a reason').max(1000) }),
) {}

// ---------- Enquiries ----------

export class EnquiryListQueryDto extends createZodDto(
  listQuery.extend({ status: optionalEnum(ENQUIRY_STATUSES), source: optionalEnum(ENQUIRY_SOURCES) }),
) {}

const enquiryLine = z
  .object({
    itemId: optionalId,
    productName: text(500),
    specification: text(4000),
    quantity,
    uomId: optionalId,
    targetDeliveryDate: optionalDate,
    customerReference: text(255),
  })
  .refine((line) => line.itemId || line.productName, { path: ['productName'], message: 'Choose an item or enter a product name' });

export const SaveEnquirySchema = z.object({
  enquiryDate: date,
  source: z.enum(ENQUIRY_SOURCES),
  priority: z.enum(ENQUIRY_PRIORITIES).optional().default('NORMAL'),
  salespersonUserId: optionalId,
  customerId: optionalId,
  contactName: text(120),
  contactEmail: z.preprocess(blank, z.string().trim().email('Enter a valid email').max(255).optional()),
  contactPhone: text(50),
  deliveryLocation: text(500),
  customerNotes: text(4000),
  internalNotes: text(4000),
  lines: z.array(enquiryLine).max(200).optional().default([]),
  /** True = submit for review. Customer and at least one line are then required. */
  submit: z.boolean().optional().default(false),
  rowVersion: rowVersion.optional(),
});
export class SaveEnquiryDto extends createZodDto(SaveEnquirySchema) {}

// ---------- Quotations ----------

export class QuotationListQueryDto extends createZodDto(
  listQuery.extend({ status: optionalEnum(QUOTATION_STATUSES), enquiryId: optionalId }),
) {}

const pricedLine = z
  .object({
    itemId: bigintIdSchema,
    specification: text(4000),
    quantity,
    uomId: bigintIdSchema,
    unitPrice: decimal,
    discountType: z.enum(DISCOUNT_TYPES).optional().default('PERCENT'),
    discountValue: amount,
    taxPct: z.preprocess((value) => blank(value) ?? '0', percent),
  })
  .refine((line) => line.discountType !== 'PERCENT' || Number(line.discountValue) <= 100, {
    path: ['discountValue'],
    message: 'Discount must be 100% or less',
  });

const offerFields = {
  quotationDate: date,
  validUntil: date,
  currencyId: bigintIdSchema,
  deliveryPeriod: text(500),
  deliveryLocation: text(500),
  paymentTerms: text(500),
  warranty: text(500),
  installation: text(500),
  freightTerms: text(500),
  otherTerms: text(4000),
  internalNotes: text(4000),
  freightAmount: amount,
  otherCharges: amount,
  lines: z.array(pricedLine).min(1, 'Add at least one line').max(200),
};
const validity = {
  check: (value: { quotationDate: string; validUntil: string }) => value.validUntil >= value.quotationDate,
  message: { path: ['validUntil'], message: 'Valid until cannot be before the quotation date' },
};

export const CreateQuotationSchema = z
  .object({ ...offerFields, customerId: optionalId, enquiryId: optionalId, contactName: text(120), salespersonUserId: optionalId })
  .refine(validity.check, validity.message);
export class CreateQuotationDto extends createZodDto(CreateQuotationSchema) {}

/** Edits the current draft revision. Reason fields apply from Rev 1 on. */
export const UpdateQuotationSchema = z
  .object({
    ...offerFields,
    contactName: text(120),
    salespersonUserId: optionalId,
    revisionReason: optionalEnum(REVISION_REASONS),
    revisionNote: text(1000),
    rowVersion,
  })
  .refine(validity.check, validity.message);
export class UpdateQuotationDto extends createZodDto(UpdateQuotationSchema) {}

export const CreateRevisionSchema = z
  .object({ ...offerFields, revisionReason: z.enum(REVISION_REASONS), revisionNote: text(1000), rowVersion })
  .refine(validity.check, validity.message);
export class CreateRevisionDto extends createZodDto(CreateRevisionSchema) {}

export class CalculateDto extends createZodDto(
  z.object({
    freightAmount: amount,
    otherCharges: amount,
    lines: z
      .array(
        z.object({
          quantity: decimal,
          unitPrice: decimal,
          discountType: z.enum(DISCOUNT_TYPES).optional().default('PERCENT'),
          discountValue: amount,
          taxPct: z.preprocess((value) => blank(value) ?? '0', percent),
        }),
      )
      .max(200),
  }),
) {}

export class CompareQueryDto extends createZodDto(
  z.object({ from: z.coerce.number().int().min(0), to: z.coerce.number().int().min(0) }),
) {}

// ---------- Customer purchase orders ----------

export class CustomerPoListQueryDto extends createZodDto(
  listQuery.omit({ salespersonUserId: true }).extend({
    status: optionalEnum(CUSTOMER_PO_STATUSES),
    /** Verified POs that do not have a live sales order yet. */
    withoutOrder: z.preprocess((value) => value === 'true' || value === true, z.boolean()).optional(),
  }),
) {}

const customerPoLine = z.intersection(pricedLine, z.object({ revisionLineId: optionalId, deliveryDate: optionalDate }));

export const SaveCustomerPoSchema = z.object({
  customerPoNo: z.string().trim().min(1, 'Enter the customer PO number').max(80),
  poDate: date,
  receivedDate: date,
  revisionId: bigintIdSchema,
  deliveryTerms: text(500),
  deliveryLocation: text(500),
  paymentTerms: text(500),
  notes: text(4000),
  freightAmount: amount,
  otherCharges: amount,
  lines: z.array(customerPoLine).min(1, 'Add at least one line').max(200),
  rowVersion: rowVersion.optional(),
});
export class SaveCustomerPoDto extends createZodDto(SaveCustomerPoSchema) {}

export class VerifyCustomerPoDto extends createZodDto(
  z.object({ rowVersion, note: text(2000), approveDifferences: z.boolean().optional().default(false) }),
) {}

// ---------- Sales orders ----------

export class SalesOrderListQueryDto extends createZodDto(
  listQuery.extend({ status: optionalEnum(SALES_ORDER_STATUSES) }),
) {}

const orderFields = {
  orderDate: date,
  branchId: optionalId,
  requestedDeliveryDate: optionalDate,
  deliveryLocation: text(500),
  notes: text(4000),
  internalNotes: text(4000),
  salespersonUserId: optionalId,
  /** Only delivery can be set per line. Item, quantity and price come from the verified PO. */
  lines: z
    .array(z.object({ customerPoLineId: bigintIdSchema, deliveryDate: optionalDate, deliveryLocation: text(500) }))
    .max(200)
    .optional()
    .default([]),
};
export class CreateSalesOrderDto extends createZodDto(
  z.object({
    ...orderFields,
    customerPoId: bigintIdSchema,
    /** True = confirm at once. Needs sales_orders:approve. */
    confirm: z.boolean().optional().default(false),
  }),
) {}
export class UpdateSalesOrderDto extends createZodDto(z.object({ ...orderFields, rowVersion })) {}
