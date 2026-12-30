import { MongoExistsExpr, type MongoFilterExpr } from '@internal/mongo-query-ast/execution';

/** Fixed through 8.x: two copies of the package at different versions recognise each other's `all()` by this key. */
const allMark = Symbol.for('@prisma/orm-mongo/all');

/** The filter every document matches, `_id $exists: true`, marked so that `where` reads it as every document on purpose. To the driver it is any other `$exists`. */
class EveryDocumentExpr extends MongoExistsExpr {
  constructor() {
    super('_id', true);
  }

  get [allMark](): true {
    return true;
  }
}

/**
 * A filter every document matches. `where(all())` says that a write changes every document on purpose: `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` refuse a collection whose filter has no condition otherwise. It does not choose a document for `updateFirst`, `deleteFirst` or `upsert`.
 */
export function all(): MongoFilterExpr {
  return new EveryDocumentExpr();
}

/** Whether a filter is the result of `all()`, from this copy of the package or another. */
export function isAll(filter: unknown): boolean {
  return typeof filter === 'object' && filter !== null && allMark in filter;
}

/** Whether a filter matches every document: `all()`, or an `$and` whose parts all do. Only `all()` itself says every document on purpose; an `$and` of it is no condition, as in SQL. */
export function isTriviallyTrue(filter: MongoFilterExpr): boolean {
  if (isAll(filter)) return true;
  return filter.kind === 'and' && filter.exprs.every(isTriviallyTrue);
}
