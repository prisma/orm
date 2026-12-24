import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { MongoFilterExpr } from '@internal/mongo-query-ast/execution';
import type { MongoValue } from '@internal/mongo-value';

/**
 * The `_id` that `filter`, which names stored names, gives the document an upsert inserts, so that no generated id may be sent: MongoDB copies the one `_id` every match must have, and refuses an upsert that sets another. It reads `$in` with one value and `$or` with one branch as the equality they are. Undefined does not mean that the filter leaves `_id` out.
 */
export function documentIdFixedBy(filter: MongoFilterExpr): MongoValue | undefined {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID ? onlyValue(filter.op, filter.value) : undefined;
    case 'and':
      return filter.exprs.map(documentIdFixedBy).find((id) => id !== undefined);
    case 'or':
      return filter.exprs.length === 1 ? filter.exprs.map(documentIdFixedBy)[0] : undefined;
    default:
      return undefined;
  }
}

function onlyValue(op: string, value: MongoValue): MongoValue | undefined {
  if (op === '$eq') return value;
  return op === '$in' && Array.isArray(value) && value.length === 1 ? value[0] : undefined;
}
