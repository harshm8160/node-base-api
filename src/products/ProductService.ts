import type { Product } from '@prisma/client';
import { z } from 'zod';
import { BaseService, type ListArgs } from '../base/BaseService';

const schema = z
  .object({
    name: z.string().trim().min(1).max(120),
    material: z.string().trim().min(1).max(60),
    color: z.string().trim().min(1).max(40),
    pricePerSqmCents: z.number().int().positive(),
  })
  .strict();

/** A simple resource. Everyone may read products, and only admins may change them. */
export class ProductService extends BaseService<Product> {
  protected readonly fields = {
    id: 'number',
    name: 'string',
    material: 'string',
    color: 'string',
    pricePerSqmCents: 'number',
  } as const;
  protected readonly createSchema = schema;
  protected readonly updateSchema = schema.partial();

  constructor() {
    super('product');
  }

  protected create(data: z.infer<typeof schema>): Promise<Product> {
    return this.model.create({ data });
  }

  protected update(id: number, _existing: Product, data: Partial<z.infer<typeof schema>>): Promise<Product> {
    return this.model.update({ where: { id }, data });
  }

  /** Old quotes still need the product, so it is archived and not removed. */
  protected delete(id: number): Promise<Product> {
    return this.model.update({ where: { id }, data: { archived: true } });
  }

  /** Overrides the base list: adds one condition, then lets the base do the rest. */
  protected list(args: ListArgs) {
    return super.list({ ...args, where: { AND: [args.where, { archived: false }] } });
  }
}
