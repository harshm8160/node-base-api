import type { Prisma } from '@prisma/client';
import { z, type ZodType } from 'zod';
import { db } from '../db';
import { badRequest, forbidden, notFound, unauthorized } from './errors';
import { parseListQuery, type Fields, type OrderBy, type VirtualFilters, type Where } from './listQuery';

/** Who is making the request. */
export interface Caller {
  id: number;
  role: 'admin' | 'customer';
}

/** The parts of a request a service may use. It is passed to every method and never stored. */
export interface RequestData {
  caller?: Caller;
  body?: unknown;
  query?: Record<string, unknown>;
}

export interface ListArgs {
  where: Where;
  orderBy: OrderBy;
  skip: number;
  take: number;
  include?: Record<string, unknown>;
}

type ExpandFunction<Row> = (row: Row, reqData: RequestData) => unknown;

/**
 * The shared part of every resource.
 *
 * The base decides HOW a request runs: sign-in, access, validation, "does it exist", lists.
 * The child decides WHAT is saved, in `create`, `update` and `delete`.
 *
 * One service object serves every request, so never keep request data on `this`.
 * Two requests at the same time would read each other's values.
 */
export abstract class BaseService<Row extends { id: number }> {
  /** @param modelKey the Prisma model, for example 'quote'. A wrong name does not compile. */
  protected constructor(protected readonly modelKey: Uncapitalize<Prisma.ModelName>) {}

  // ---------------------------------------------------------------- A child must write these

  /** Fields a caller may filter and sort by. */
  protected abstract readonly fields: Fields;
  protected abstract readonly createSchema: ZodType;
  protected abstract readonly updateSchema: ZodType;

  protected abstract create(data: any, reqData: RequestData): Promise<Row>;
  protected abstract update(id: number, existing: Row, data: any, reqData: RequestData): Promise<Row>;
  protected abstract delete(id: number, reqData: RequestData, existing: Row): Promise<unknown>;

  // ---------------------------------------------------------------- A child may override these

  /** Filters that are not columns. Each one returns a database condition. */
  protected readonly virtualFilters: VirtualFilters = {};
  /** Related records for `?expands=`, loaded in the same call as the rows. */
  protected readonly expandRelations: Record<string, unknown> = {};
  /** Calculated values for `?expands=`, worked out for each row. */
  protected readonly expandFunctions: Record<string, ExpandFunction<Row>> = {};

  /**
   * Which rows belong to a customer. `null` means shared data: customers may read all of it
   * and change none of it. Admins are never limited by this.
   */
  protected ownerFilter(_customerId: number): Where | null {
    return null;
  }

  /** Customers may not create anything unless the child allows it. */
  protected async checkAuthorizationForCreate(caller: Caller, _data: any): Promise<void> {
    if (caller.role !== 'admin') throw forbidden();
  }

  /** Runs the list query. `where` is already limited to rows the caller may see. */
  protected async list(args: ListArgs): Promise<{ totalCount: number; rows: Row[] }> {
    const [totalCount, rows] = await Promise.all([this.model.count({ where: args.where }), this.model.findMany(args)]);
    return { totalCount, rows };
  }

  // ---------------------------------------------------------------- Called by the controller

  handleCreate(reqData: RequestData) {
    return this.createFlow(reqData, (data) => this.create(data, reqData));
  }

  handleUpdate(id: number, reqData: RequestData) {
    return this.updateFlow(id, reqData, (existing, data) => this.update(id, existing, data, reqData));
  }

  handleDelete(id: number, reqData: RequestData) {
    return this.deleteFlow(id, reqData, (existing) => this.delete(id, reqData, existing));
  }

  async handleList(reqData: RequestData) {
    const caller = this.signedIn(reqData);
    const { where, orderBy, page, pageSize, expands } = parseListQuery(reqData.query ?? {}, this.fields, this.virtualFilters);
    const expand = this.readExpands(expands);
    const { totalCount, rows } = await this.list({
      where: { AND: [where, this.visibleTo(caller)] },
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: expand.include,
    });
    return { totalCount, page, pageSize, rows: await Promise.all(rows.map((row) => expand.apply(row, reqData))) };
  }

  async handleDetail(id: number, reqData: RequestData) {
    const expand = this.readExpands(reqData.query?.expands);
    return expand.apply(await this.fetchById(id, this.signedIn(reqData), expand.include), reqData);
  }

  // ---------------------------------------------------------------- Flows
  // The standard endpoints use these. A custom endpoint passes its own action, and its own
  // schema if the input is different, so it gets the same checks in the same order.

  protected async createFlow<Result>(
    reqData: RequestData,
    action: (data: any) => Promise<Result>,
    schema: ZodType = this.createSchema,
  ): Promise<Result> {
    const caller = this.signedIn(reqData);
    const data = this.validate(schema, reqData.body);
    await this.checkAuthorizationForCreate(caller, data);
    return action(data);
  }

  protected async updateFlow<Result>(
    id: number,
    reqData: RequestData,
    action: (existing: Row, data: any) => Promise<Result>,
    schema: ZodType = this.updateSchema,
  ): Promise<Result> {
    const existing = await this.fetchForWrite(id, reqData);
    return action(existing, this.validate(schema, reqData.body));
  }

  protected async deleteFlow<Result>(
    id: number,
    reqData: RequestData,
    action: (existing: Row) => Promise<Result>,
  ): Promise<Result> {
    return action(await this.fetchForWrite(id, reqData));
  }

  // ---------------------------------------------------------------- Helpers

  /** The Prisma model for this service. */
  protected get model(): any {
    return (db as any)[this.modelKey];
  }

  /** A row the caller may not see is "not found", so nobody can learn which ids exist. */
  protected async fetchById(id: number, caller: Caller, include?: Record<string, unknown>): Promise<Row> {
    const row = await this.model.findFirst({ where: { AND: [{ id }, this.visibleTo(caller)] }, include });
    if (!row) throw notFound(this.modelKey);
    return row;
  }

  private async fetchForWrite(id: number, reqData: RequestData): Promise<Row> {
    const caller = this.signedIn(reqData);
    if (caller.role !== 'admin' && !this.ownerFilter(caller.id)) throw forbidden();
    return this.fetchById(id, caller);
  }

  private visibleTo(caller: Caller): Where {
    return caller.role === 'admin' ? {} : (this.ownerFilter(caller.id) ?? {});
  }

  private signedIn(reqData: RequestData): Caller {
    if (!reqData.caller) throw unauthorized();
    return reqData.caller;
  }

  private validate(schema: ZodType, input: unknown): any {
    const result = schema.safeParse(input ?? {});
    if (!result.success) throw badRequest('Some fields are not valid', z.flattenError(result.error));
    return result.data;
  }

  /** Splits `?expands=product,daysToExpiry` into related records and calculated values. */
  private readExpands(raw: unknown) {
    if (raw !== undefined && typeof raw !== 'string') throw badRequest('"expands" must be a list like a,b');
    const names = [...new Set((raw ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
    const include: Record<string, unknown> = {};
    const functions: [string, ExpandFunction<Row>][] = [];
    for (const name of names) {
      if (Object.hasOwn(this.expandRelations, name)) include[name] = this.expandRelations[name];
      else if (Object.hasOwn(this.expandFunctions, name)) functions.push([name, this.expandFunctions[name]!]);
      else throw badRequest(`Unknown expand "${name}"`);
    }
    return {
      include: Object.keys(include).length ? include : undefined,
      apply: async (row: Row, reqData: RequestData) => {
        const values = await Promise.all(functions.map(async ([name, run]) => [name, await run(row, reqData)]));
        return { ...row, ...Object.fromEntries(values) };
      },
    };
  }
}
