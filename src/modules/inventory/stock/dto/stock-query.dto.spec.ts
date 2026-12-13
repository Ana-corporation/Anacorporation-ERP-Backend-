import { UpdateMinimumQuantitySchema } from './stock-query.dto';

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
