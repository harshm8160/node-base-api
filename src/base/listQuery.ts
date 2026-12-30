import { badRequest } from './errors';

export type FieldType = 'string' | 'number' | 'date';
export type Fields = Record<string, FieldType>;
export type Where = Record<string, unknown>;

/** A filter that is not a column, such as `expired=true`. It returns a database condition. */
export type ComputedFilters = Record<string, (value: string) => Where>;

export interface ListArgs {
  where: Where;
  orderBy: Record<string, 'asc' | 'desc'>[];
  page: number;
  pageSize: number;
}

const MAX_PAGE_SIZE = 100;
const RESERVED = ['page', 'pageSize', 'sort'];
const OPERATORS = ['min', 'max', 'like'];

/**
 * Turns `?page=2&sort=-price&color=grey&price_min=2000` into database arguments.
 *
 * Every filter becomes part of `where`, computed ones too. So the rows and the total
 * count always describe the same data, and a page is never short of rows.
 */
export function parseListQuery(query: Record<string, unknown>, fields: Fields, computed: ComputedFilters = {}): ListArgs {
  const conditions: Where[] = [];

  for (const [key, raw] of Object.entries(query)) {
    if (RESERVED.includes(key)) continue;
    if (typeof raw !== 'string') throw badRequest(`Use "${key}" only once`);

    if (Object.hasOwn(computed, key)) {
      conditions.push(computed[key]!(raw));
      continue;
    }

    const operator = OPERATORS.find((op) => key.endsWith(`_${op}`));
    const field = operator ? key.slice(0, -operator.length - 1) : key;
    const type = Object.hasOwn(fields, field) ? fields[field] : undefined;
    if (!type) throw badRequest(`Unknown filter "${key}"`);
    conditions.push({ [field]: condition(key, operator, type, raw) });
  }

  return {
    where: conditions.length ? { AND: conditions } : {},
    orderBy: parseSort(query.sort, fields),
    page: positiveInt(query.page, 'page', 1),
    pageSize: Math.min(positiveInt(query.pageSize, 'pageSize', 20), MAX_PAGE_SIZE),
  };
}

function condition(key: string, operator: string | undefined, type: FieldType, raw: string): unknown {
  if (operator === 'like') {
    if (type !== 'string') throw badRequest(`"${key}" works only on text`);
    return { contains: raw };
  }
  if (operator && type === 'string') throw badRequest(`"${key}" does not work on text`);

  const value = toValue(key, type, raw);
  if (operator === 'min') return { gte: value };
  if (operator === 'max') return { lte: value };
  return value;
}

function toValue(key: string, type: FieldType, raw: string): string | number | Date {
  if (type === 'string') return raw;
  if (type === 'number') {
    const number = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(number)) throw badRequest(`"${key}" must be a number`);
    return number;
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw badRequest(`"${key}" must be a date`);
  return date;
}

function parseSort(raw: unknown, fields: Fields): ListArgs['orderBy'] {
  // The id always comes last. Without it, rows with equal values can repeat on two pages.
  if (raw === undefined) return [{ id: 'desc' }];
  const field = typeof raw === 'string' ? raw.replace(/^-/, '') : '';
  if (!Object.hasOwn(fields, field)) throw badRequest('Unknown sort field');
  const direction = (raw as string).startsWith('-') ? 'desc' : 'asc';
  return field === 'id' ? [{ id: direction }] : [{ [field]: direction }, { id: 'desc' }];
}

function positiveInt(raw: unknown, name: string, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,8}$/.test(raw)) throw badRequest(`"${name}" must be a positive whole number`);
  return Number(raw);
}
