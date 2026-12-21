import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';
import { StockMovementType } from '@prisma/client';
import { ListQuerySchema } from '@/common/dto/pagination.dto';
import { bigintIdSchema } from '@/common/zod/common.schemas';

const booleanParam = z.preprocess(
  (value) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value),
  z.boolean().optional(),
);

/** Comma list or repeated param: movementType=MATERIAL_ISSUE,ADJUSTMENT_OUT */
const movementTypes = z.preprocess(
  (value) =>
    value === undefined || value === ''
      ? undefined
      : (Array.isArray(value) ? value : String(value).split(','))
          .map((v) => String(v).trim().toUpperCase())
          .filter(Boolean),
  z.array(z.nativeEnum(StockMovementType)).optional(),
);

const stockFilterShape = {
  itemId: bigintIdSchema.optional(),
  siteId: bigintIdSchema.optional(),
  branchId: bigintIdSchema.optional(),
  inventoryLocationId: bigintIdSchema.optional(),
  warehouseId: bigintIdSchema.optional(),
  storageBinId: bigintIdSchema.optional(),
};

export const CurrentStockQuerySchema = ListQuerySchema.extend({
  ...stockFilterShape,
  /** Stock held at this vendor (sub-contractor locations) */
  vendorId: bigintIdSchema.optional(),
  /** All locations of one store (e.g. the Sub Contractor store = stock at all vendors) */
  storeCategoryId: bigintIdSchema.optional(),
  /** Default false: rows at 0 are hidden */
  includeZero: booleanParam,
});

export const StockLedgerQuerySchema = ListQuerySchema.extend({
  ...stockFilterShape,
  movementType: movementTypes,
  transactionType: movementTypes,
  documentNumber: z.string().trim().max(30).optional(),
});

export class CurrentStockQueryDto extends createZodDto(CurrentStockQuerySchema) {}
export class StockLedgerQueryDto extends createZodDto(StockLedgerQuerySchema) {}

/** Single-bin available qty for Issue / Transfer line pickers. */
export const AvailableQtyQuerySchema = z.object({
  itemId: bigintIdSchema,
  inventoryLocationId: bigintIdSchema.optional(),
  warehouseId: bigintIdSchema.optional(),
  storageBinId: bigintIdSchema.optional().nullable(),
}).refine((q) => Boolean(q.inventoryLocationId || q.warehouseId), {
  message: 'inventoryLocationId or warehouseId is required',
  path: ['inventoryLocationId'],
});
export class AvailableQtyQueryDto extends createZodDto(AvailableQtyQuerySchema) {}

/** null clears the store minimum. Up to 6 decimal places, matching stock quantities. */
const minimumQuantityValue = z.preprocess((value) => {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
}, z.union([
  z.null(),
  z.string().regex(/^\d+(\.\d{1,6})?$/, 'Minimum quantity must be zero or greater, with at most 6 decimal places'),
]));

export const UpdateMinimumQuantitySchema = z
  .object({
    itemId: bigintIdSchema,
    inventoryLocationId: bigintIdSchema.optional(),
    warehouseId: bigintIdSchema.optional(),
    minimumQuantity: minimumQuantityValue,
  })
  .refine((q) => Boolean(q.inventoryLocationId || q.warehouseId), {
    message: 'inventoryLocationId or warehouseId is required',
    path: ['inventoryLocationId'],
  });

export class UpdateMinimumQuantityDto extends createZodDto(UpdateMinimumQuantitySchema) {}

export const UpdateAlertBufferSchema = z
  .object({
    itemId: bigintIdSchema,
    inventoryLocationId: bigintIdSchema.optional(),
    warehouseId: bigintIdSchema.optional(),
    alertBufferPercent: z.coerce
      .number()
      .min(0, 'Alert buffer must be between 0 and 100')
      .max(100, 'Alert buffer must be between 0 and 100')
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
        'Alert buffer can have at most 2 decimal places',
      ),
  })
  .refine((q) => Boolean(q.inventoryLocationId || q.warehouseId), {
    message: 'inventoryLocationId or warehouseId is required',
    path: ['inventoryLocationId'],
  });

export class UpdateAlertBufferDto extends createZodDto(UpdateAlertBufferSchema) {}

export const UpdateDailyStockAlertScheduleSchema = z.object({
  triggerTime: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Trigger time must be in 24-hour HH:mm format'),
  timezone: z.string().trim().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
});

export class UpdateDailyStockAlertScheduleDto extends createZodDto(UpdateDailyStockAlertScheduleSchema) {}
