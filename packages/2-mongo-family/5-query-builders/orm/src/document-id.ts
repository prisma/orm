import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { MongoFilterExpr } from '@internal/mongo-query-ast/execution';

/**
 * Whether `filter`, which names stored names, gives the `_id` of the document an upsert inserts, so that no generated id may be sent: MongoDB copies the one `_id` every match must have, and refuses an upsert that sets another. It reads `$in` with one value and `$or` with one branch as the equality they are. False does not mean that the filter leaves `_id` out.
 */
export function fixesDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID && isOneValue(filter.op, filter.value);
    case 'and':
      return filter.exprs.some(fixesDocumentId);
    case 'or':
      return filter.exprs.length === 1 && filter.exprs.every(fixesDocumentId);
    default:
      return false;
  }
}

function isOneValue(op: string, value: unknown): boolean {
  return op === '$eq' || (op === '$in' && Array.isArray(value) && value.length === 1);
}
