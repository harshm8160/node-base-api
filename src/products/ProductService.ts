import type { Product } from '@prisma/client';
import { z } from 'zod';
import { BaseService } from '../base/BaseService';
import { db } from '../db';

const schema = z
  .object({
    name: z.string().trim().min(1).max(120),
    material: z.string().trim().min(1).max(60),
    color: z.string().trim().min(1).max(40),
    pricePerSqmCents: z.number().int().positive(),
  })
  .strict();

/** A plain resource. The base does all the work, so there are no methods here. */
export class ProductService extends BaseService<Product> {
  protected readonly name = 'Product';
  protected readonly model = db.product;
  protected readonly fields = {
    id: 'number',
    name: 'string',
    material: 'string',
    color: 'string',
    pricePerSqmCents: 'number',
  } as const;
  protected readonly createSchema = schema;
  protected readonly updateSchema = schema.partial();
}
