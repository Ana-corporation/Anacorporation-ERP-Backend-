import { UpdateAlertBufferSchema, UpdateMinimumQuantitySchema } from './stock-query.dto';

const base = { itemId: '10', inventoryLocationId: '494' };

describe('UpdateMinimumQuantitySchema', () => {
  it('accepts a quantity, zero, and null (clear)', () => {
    expect(UpdateMinimumQuantitySchema.parse({ ...base, minimumQuantity: '12.5' }).minimumQuantity).toBe('12.5');
    expect(UpdateMinimumQuantitySchema.parse({ ...base, minimumQuantity: 0 }).minimumQuantity).toBe('0');
    expect(UpdateMinimumQuantitySchema.parse({ ...base, minimumQuantity: null }).minimumQuantity).toBeNull();
    expect(UpdateMinimumQuantitySchema.parse({ ...base, warehouseId: '494', minimumQuantity: '3' }).warehouseId).toBe('494');
  });

  it('rejects a missing store, negatives, and more than 6 decimal places', () => {
    expect(UpdateMinimumQuantitySchema.safeParse({ itemId: '10', minimumQuantity: '1' }).success).toBe(false);
    expect(UpdateMinimumQuantitySchema.safeParse({ ...base, minimumQuantity: -1 }).success).toBe(false);
    expect(UpdateMinimumQuantitySchema.safeParse({ ...base, minimumQuantity: '1.1234567' }).success).toBe(false);
    expect(UpdateMinimumQuantitySchema.safeParse({ ...base, minimumQuantity: 'abc' }).success).toBe(false);
  });
});

describe('UpdateAlertBufferSchema', () => {
  it('accepts 0, 25, and 100, including two decimal places', () => {
    expect(UpdateAlertBufferSchema.parse({ ...base, alertBufferPercent: 0 }).alertBufferPercent).toBe(0);
    expect(UpdateAlertBufferSchema.parse({ ...base, alertBufferPercent: '25.5' }).alertBufferPercent).toBe(25.5);
    expect(UpdateAlertBufferSchema.parse({ ...base, alertBufferPercent: 100 }).alertBufferPercent).toBe(100);
  });

  it('rejects a missing store, values outside 0 to 100, and more than 2 decimal places', () => {
    expect(UpdateAlertBufferSchema.safeParse({ itemId: '10', alertBufferPercent: 25 }).success).toBe(false);
    expect(UpdateAlertBufferSchema.safeParse({ ...base, alertBufferPercent: -1 }).success).toBe(false);
    expect(UpdateAlertBufferSchema.safeParse({ ...base, alertBufferPercent: 100.01 }).success).toBe(false);
    expect(UpdateAlertBufferSchema.safeParse({ ...base, alertBufferPercent: 12.555 }).success).toBe(false);
    expect(UpdateAlertBufferSchema.safeParse({ ...base, alertBufferPercent: 'abc' }).success).toBe(false);
  });
});
