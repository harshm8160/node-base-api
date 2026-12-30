import { z, type ZodType } from 'zod';
import { badRequest, forbidden, notFound } from './errors';
import { parseListQuery, type ComputedFilters, type Fields, type Where } from './listQuery';

/** Who is making the request. Passed to every method, never stored on the service. */
export interface Caller {
  id: number;
  role: 'admin' | 'customer';
}

/** The few database methods the base needs. Every Prisma model has them. */
export interface Model<Row> {
  findMany(args: any): Promise<Row[]>;
  findFirst(args: any): Promise<Row | null>;
  count(args: any): Promise<number>;
  create(args: any): Promise<Row>;
  update(args: any): Promise<Row>;
  delete(args: any): Promise<Row>;
}

/**
 * Everything a normal resource needs: list, get, create, update and delete.
 *
 * A child service describes its fields and rules, and overrides a method only when it
 * has to work differently.
 *
 * One service object serves every request, so it must not remember anything about a
 * single request. If it did, two requests at the same time could read each other's data.
 */
export abstract class BaseService<Row extends { id: number }> {
  protected abstract readonly name: string;
  protected abstract readonly model: Model<Row>;
  /** Fields a caller may filter and sort by. */
  protected abstract readonly fields: Fields;
  protected abstract readonly createSchema: ZodType;
  protected abstract readonly updateSchema: ZodType;
  protected readonly computedFilters: ComputedFilters = {};

  async list(query: Record<string, unknown>, caller: Caller) {
    const { where, orderBy, page, pageSize } = parseListQuery(query, this.fields, this.computedFilters);
    const visible = { AND: [where, this.visibleTo(caller)] };
    const [total, rows] = await Promise.all([
      this.model.count({ where: visible }),
      this.model.findMany({ where: visible, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { rows, total, page, pageSize };
  }

  /** A row the caller may not see is "not found", so nobody can learn which ids exist. */
  async get(id: number, caller: Caller): Promise<Row> {
    const row = await this.model.findFirst({ where: { AND: [{ id }, this.visibleTo(caller)] } });
    if (!row) throw notFound(this.name);
    return row;
  }

  async create(input: unknown, caller: Caller): Promise<Row> {
    this.assertCanWrite(caller);
    const data = await this.beforeCreate(this.parse(this.createSchema, input), caller);
    return this.model.create({ data });
  }

  async update(id: number, input: unknown, caller: Caller): Promise<Row> {
    this.assertCanWrite(caller);
    const existing = await this.get(id, caller);
    const data = await this.beforeUpdate(this.parse(this.updateSchema, input), existing, caller);
    return this.model.update({ where: { id }, data });
  }

  async remove(id: number, caller: Caller): Promise<void> {
    this.assertCanWrite(caller);
    await this.get(id, caller);
    await this.model.delete({ where: { id } });
  }

  // ---- What a child can change ----

  /** Which rows the caller may see. The default is all of them, for shared data like products. */
  protected visibleTo(_caller: Caller): Where {
    return {};
  }

  /** Only admins may write, unless a child says otherwise. */
  protected assertCanWrite(caller: Caller): void {
    if (caller.role !== 'admin') throw forbidden();
  }

  protected async beforeCreate(data: any, _caller: Caller): Promise<any> {
    return data;
  }

  protected async beforeUpdate(data: any, _existing: Row, _caller: Caller): Promise<any> {
    return data;
  }

  private parse(schema: ZodType, input: unknown): any {
    const result = schema.safeParse(input ?? {});
    if (!result.success) throw badRequest('Some fields are not valid', z.flattenError(result.error).fieldErrors);
    return result.data;
  }
}
