import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { MongoFilterExpr } from '@internal/mongo-query-ast/execution';

/**
 * Whether `filter`, which names stored names, fixes the `_id` of the document an upsert inserts: MongoDB copies an equality on `_id` that every match must satisfy, and refuses an upsert that sets another `_id`.
 */
export function fixesDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID && filter.op === '$eq';
    case 'and':
      return filter.exprs.some(fixesDocumentId);
    default:
      return false;
  }
}
