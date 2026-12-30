import type { Quote } from '@prisma/client';
import { z } from 'zod';
import { BaseService, type RequestData } from '../base/BaseService';
import { badRequest } from '../base/errors';
import { db } from '../db';

const DAY = 24 * 60 * 60 * 1000;
const DAYS_VALID = 30;

const areaSqm = z.number().positive().max(100_000);
const createSchema = z.object({ productId: z.number().int().positive(), areaSqm }).strict();
const updateSchema = z.object({ areaSqm }).strict();
const noInput = z.object({}).strict();

/** A resource with its own rules: prices, owners, virtual fields and one extra action. */
export class QuoteService extends BaseService<Quote> {
  protected readonly fields = {
    id: 'number',
    productId: 'number',
    status: 'string',
    totalCents: 'number',
    createdAt: 'date',
  } as const;
  protected readonly createSchema = createSchema;
  protected readonly updateSchema = updateSchema;

  /** `?filters[expired]=true`. It is not a column, but the database still answers it. */
  protected readonly virtualFilters = {
    expired: (value: string) => {
      if (value !== 'true' && value !== 'false') throw badRequest('"expired" must be true or false');
      return { validUntil: value === 'true' ? { lt: new Date() } : { gte: new Date() } };
    },
  };

  /** `?expands=product,daysToExpiry` */
  protected readonly expandRelations = { product: { select: { id: true, name: true, color: true } } };
  protected readonly expandFunctions = {
    daysToExpiry: (quote: Quote) => Math.max(0, Math.ceil((quote.validUntil.getTime() - Date.now()) / DAY)),
  };

  constructor() {
    super('quote');
  }

  /** The price comes from the product, never from the request, so a caller cannot set it. */
  protected async create(data: z.infer<typeof createSchema>, reqData: RequestData): Promise<Quote> {
    const totalCents = await this.total(data.productId, data.areaSqm);
    const validUntil = new Date(Date.now() + DAYS_VALID * DAY);
    return this.model.create({ data: { ...data, customerId: reqData.caller!.id, totalCents, validUntil } });
  }

  protected async update(id: number, existing: Quote, data: z.infer<typeof updateSchema>): Promise<Quote> {
    this.assertDraft(existing);
    const totalCents = await this.total(existing.productId, data.areaSqm);
    // The status is checked again here, in case the quote was accepted a moment ago.
    return this.model.update({ where: { id, status: 'draft' }, data: { ...data, totalCents } });
  }

  protected async delete(id: number, _reqData: RequestData, existing: Quote): Promise<Quote> {
    this.assertDraft(existing);
    return this.model.delete({ where: { id, status: 'draft' } });
  }

  /** A custom action: POST /quotes/:id/accept. The flow does the same checks as a normal update. */
  handleAccept(id: number, reqData: RequestData): Promise<Quote> {
    return this.updateFlow(
      id,
      reqData,
      async (existing) => {
        this.assertDraft(existing);
        if (existing.validUntil < new Date()) throw badRequest('This quote has expired');
        return this.model.update({ where: { id, status: 'draft' }, data: { status: 'accepted' } });
      },
      noInput,
    );
  }

  /** Customers see and change only their own quotes. */
  protected ownerFilter(customerId: number) {
    return { customerId };
  }

  /** Customers may create quotes. `create` always makes the caller the owner. */
  protected async checkAuthorizationForCreate(): Promise<void> {}

  private assertDraft(quote: Quote): void {
    if (quote.status !== 'draft') throw badRequest('An accepted quote cannot be changed');
  }

  private async total(productId: number, area: number): Promise<number> {
    const product = await db.product.findUnique({ where: { id: productId } });
    if (!product || product.archived) throw badRequest('This product is not available');
    return Math.round(product.pricePerSqmCents * area);
  }
}
