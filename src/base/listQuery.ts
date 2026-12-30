import { badRequest } from './errors';

export type FieldType = 'string' | 'number' | 'date';
export type Fields = Record<string, FieldType>;
export type Where = Record<string, unknown>;
export type OrderBy = Record<string, 'asc' | 'desc'>[];

/** A filter that is not a column, such as `filters[expired]=true`. It returns a database condition. */
export type VirtualFilters = Record<string, (value: string) => Where>;

const MAX_PAGE_SIZE = 100;
const PARAMETERS = ['filters', 'sort', 'page', 'pageSize', 'expands'];

/**
 * Turns `?filters[color]=grey&sort=-name&page=2` into database arguments.
 *
 * Every filter becomes part of `where`, virtual ones too. So the rows and the total
 * count always describe the same data, and a page is never short of rows.
 */
export function parseListQuery(query: Record<string, unknown>, fields: Fields, virtualFilters: VirtualFilters) {
  for (const key of Object.keys(query)) {
    if (!PARAMETERS.includes(key)) throw badRequest(`Unknown option "${key}"`);
  }
  return {
    where: parseFilters(query.filters, fields, virtualFilters),
    orderBy: parseSort(query.sort, fields),
    page: positiveInt(query.page, 'page', 1),
    pageSize: Math.min(positiveInt(query.pageSize, 'pageSize', 20), MAX_PAGE_SIZE),
    expands: query.expands,
  };
}

function parseFilters(raw: unknown, fields: Fields, virtualFilters: VirtualFilters): Where {
  if (raw === undefined) return {};
  if (!isObject(raw)) throw badRequest('Write filters like filters[color]=grey');

  const conditions = Object.entries(raw).map(([key, value]) => {
    if (Object.hasOwn(virtualFilters, key)) return virtualFilters[key]!(text(key, value));
    const type = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (!type) throw badRequest(`Unknown filter "${key}"`);
    if (!isObject(value)) return { [key]: toValue(key, type, text(key, value)) };
    return { AND: Object.entries(value).map(([operator, v]) => ({ [key]: condition(key, type, operator, text(key, v)) })) };
  });
  return { AND: conditions };
}

function condition(key: string, type: FieldType, operator: string, raw: string): Where {
  if (operator === 'like' && type === 'string') return { contains: raw };
  if ((operator === 'gte' || operator === 'lte') && type !== 'string') return { [operator]: toValue(key, type, raw) };
  if (operator === 'in') return { in: raw.split(',').map((value) => toValue(key, type, value)) };
  throw badRequest(`"${operator}" does not work on "${key}"`);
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

function parseSort(raw: unknown, fields: Fields): OrderBy {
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

function text(key: string, value: unknown): string {
  if (typeof value !== 'string') throw badRequest(`Use the filter "${key}" only once`);
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
