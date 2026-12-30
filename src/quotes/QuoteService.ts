import type { Quote } from '@prisma/client';
import { z } from 'zod';
import { BaseService, type Caller } from '../base/BaseService';
import { badRequest } from '../base/errors';
import { db } from '../db';

const DAYS_VALID = 30;

const createSchema = z.object({ productId: z.number().int().positive(), areaSqm: z.number().positive().max(100_000) }).strict();
const updateSchema = z
  .object({ areaSqm: z.number().positive().max(100_000), status: z.enum(['draft', 'accepted']) })
  .partial()
  .strict();

/** A resource with its own rules. It overrides only the parts that are different. */
export class QuoteService extends BaseService<Quote> {
  protected readonly name = 'Quote';
  protected readonly model = db.quote;
  protected readonly fields = {
    id: 'number',
    productId: 'number',
    status: 'string',
    totalCents: 'number',
    createdAt: 'date',
  } as const;
  protected readonly createSchema = createSchema;
  protected readonly updateSchema = updateSchema;

  /** `expired` is not a column, but it is still answered by the database. */
  protected readonly computedFilters = {
    expired: (value: string) => {
      if (value !== 'true' && value !== 'false') throw badRequest('"expired" must be true or false');
      return { validUntil: value === 'true' ? { lt: new Date() } : { gte: new Date() } };
    },
  };

  /** Customers see only their own quotes. The base uses this for list, get, update and delete. */
  protected visibleTo(caller: Caller) {
    return caller.role === 'admin' ? {} : { customerId: caller.id };
  }

  /** Customers may write too, but `visibleTo` keeps them to their own quotes. */
  protected assertCanWrite(): void {}

  /** The price comes from the product, never from the request, so a caller cannot set it. */
  protected async beforeCreate(data: z.infer<typeof createSchema>, caller: Caller) {
    const validUntil = new Date(Date.now() + DAYS_VALID * 24 * 60 * 60 * 1000);
    return { ...data, customerId: caller.id, totalCents: await this.total(data.productId, data.areaSqm), validUntil };
  }

  protected async beforeUpdate(data: z.infer<typeof updateSchema>, existing: Quote) {
    if (existing.status === 'accepted') throw badRequest('An accepted quote cannot be changed');
    if (data.areaSqm === undefined) return data;
    return { ...data, totalCents: await this.total(existing.productId, data.areaSqm) };
  }

  private async total(productId: number, areaSqm: number): Promise<number> {
    const product = await db.product.findUnique({ where: { id: productId } });
    if (!product) throw badRequest('This product does not exist');
    return Math.round(product.pricePerSqmCents * areaSqm);
  }
}
