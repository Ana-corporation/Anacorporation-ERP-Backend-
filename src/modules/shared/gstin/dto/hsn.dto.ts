import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

export const HsnSearchQuerySchema = z.object({
  q: z.string().trim().min(2, 'Enter at least 2 characters').max(100),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export class HsnSearchQueryDto extends createZodDto(HsnSearchQuerySchema) {}
