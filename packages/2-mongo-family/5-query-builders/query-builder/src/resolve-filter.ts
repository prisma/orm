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

/** `{ state: 'open' }` as a callback, or a fixed example when a field or a value needs more than `eq`. */
function asCallback(given: unknown): string {
  if (typeof given !== 'object' || given === null) return EXAMPLE;
  const [first, ...others] = Object.entries(given);
  const isSimple = ([name, value]: [string, unknown]) =>
    !NOT_FIELDS.has(name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && isPlainValue(value);
  if (first === undefined || !isSimple(first) || !others.every(isSimple)) return EXAMPLE;
  const equality = ([name, value]: [string, unknown]) => `f.${name}.eq(${JSON.stringify(value)})`;
  return `(f) => ${equality(first)}${others.map((other) => `.and(${equality(other)})`).join('')}`;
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
  throw notAFilter(method, 'a callback that returns a filter', filter, asCallback(filter));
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
    filter,
    'MongoFieldFilter.eq("status", "active"), and import the class from "@prisma/orm-mongo/query-ast/execution"',
  );
}

function notAFilter(method: string, takes: string, filter: unknown, example: string) {
  const given =
    typeof filter === 'object' && filter !== null
      ? 'an object of fields and values'
      : String(filter);
  return ormError(
    'ORM.ARGUMENT_INVALID',
    `${method}() takes ${takes}, not ${given}. Write ${example}.`,
    { meta: { problem: 'not-a-filter', method } },
  );
}
