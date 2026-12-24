import { isMongoFilterExpr, type MongoFilterExpr } from '@internal/mongo-query-ast/execution';
import { createFieldAccessor, type FieldAccessor } from './field-accessor';
import { ormError } from './orm-errors';
import type { NestedDocShape } from './resolve-path';
import type { DocShape } from './types';

type FilterCallback<Shape extends DocShape, Nested extends NestedDocShape> = (
  fields: FieldAccessor<Shape, Nested>,
) => MongoFilterExpr;

const EXAMPLE = '(f) => f.status.eq("active")';

/** Names that mean something else than a field on the accessor. */
const NOT_FIELDS: ReadonlySet<string> = new Set(['rawPath', 'stage']);

function isPlainValue(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

const METHODS: ReadonlyMap<string, string> = new Map(
  ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'nin', 'exists'].map((name) => [`$${name}`, name]),
);

function isProperty(name: string): boolean {
  return !NOT_FIELDS.has(name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

/** One field of `{ state: 'open' }` as the builder writes it, with `…` for a value too long to print. */
function asCondition([name, value]: [string, unknown]): string {
  const [operator, ...others] =
    typeof value === 'object' && value !== null ? Object.keys(value) : [];
  const method = others.length === 0 ? METHODS.get(operator ?? '') : undefined;
  const field = isProperty(name) ? `f.${name}` : `f(${JSON.stringify(name)})`;
  return `${field}.${method ?? 'eq'}(${isPlainValue(value) ? JSON.stringify(value) : '…'})`;
}

/** `{ state: 'open' }` as a callback, or a fixed example when a name is not one the accessor has as a property. */
function asCallback(given: object): string {
  const fields = Object.entries(given);
  const [first, ...others] = fields;
  if (first === undefined || !fields.every(([name]) => isProperty(name))) return EXAMPLE;
  return `(f) => ${asCondition(first)}${others.map((other) => `.and(${asCondition(other)})`).join('')}`;
}

/** What was given in place of a filter, and what to write instead. */
function describeGiven(given: unknown): { readonly found: string; readonly write: string } {
  if (typeof given === 'function') return { found: 'a function', write: EXAMPLE };
  if (typeof given !== 'object' || given === null) return { found: String(given), write: EXAMPLE };
  if ('node' in given) {
    const path: unknown = Reflect.get(given, '_path');
    return typeof path === 'string'
      ? { found: 'a field alone', write: `(f) => ${asCondition([path, undefined])}` }
      : {
          found: 'an aggregation expression',
          write: '(f) => expr(…) around it, with expr from "@prisma/orm-mongo/query-builder"',
        };
  }
  const prototype: unknown = Object.getPrototypeOf(given);
  return prototype === Object.prototype || prototype === null
    ? { found: 'an object of fields and values', write: asCallback(given) }
    : { found: 'something that is not a filter', write: EXAMPLE };
}

/** The filter given to `method`, as an expression or as a callback that returns one. A migration file runs without a type check, so anything else is refused here. */
export function resolveFilter<Shape extends DocShape, Nested extends NestedDocShape>(
  method: 'match' | 'upsertOne',
  filterOrFn: MongoFilterExpr | FilterCallback<Shape, Nested>,
): MongoFilterExpr {
  const filter: unknown =
    typeof filterOrFn === 'function'
      ? filterOrFn(createFieldAccessor<Shape, Nested>())
      : filterOrFn;
  if (isMongoFilterExpr(filter)) return filter;
  const { found, write } = describeGiven(filter);
  throw notAFilter(method, 'a callback that returns a filter', found, write);
}

/** Refuses an option of a stage that is not a filter expression, for the reason `resolveFilter` has. */
export function requireFilterOption(
  method: 'geoNear' | 'graphLookup',
  option: string,
  filter: unknown,
): void {
  if (filter === undefined || isMongoFilterExpr(filter)) return;
  throw notAFilter(
    method,
    `a filter expression as ${option}`,
    describeGiven(filter).found,
    'MongoFieldFilter.eq("status", "active"), and import the class from "@prisma/orm-mongo/query-ast/execution"',
  );
}

function notAFilter(method: string, takes: string, found: string, write: string) {
  return ormError(
    'ORM.ARGUMENT_INVALID',
    `${method}() takes ${takes}, not ${found}. Write ${write}.`,
    { meta: { problem: 'not-a-filter', method } },
  );
}
