import { type MongoFilterExpr, matchAllFilter } from '@internal/mongo-query-ast/execution';

const everyDocument = matchAllFilter();

/**
 * A filter every document matches. `where(all())` says that a write changes every document on purpose: `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` refuse a collection whose filter has no condition otherwise. It does not choose a document for `updateFirst`, `deleteFirst` or `upsert`.
 */
export function all(): MongoFilterExpr {
  return everyDocument;
}

export function isAll(filter: unknown): boolean {
  return filter === everyDocument;
}
