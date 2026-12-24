import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { MongoFilterExpr } from '@internal/mongo-query-ast/execution';
import { MongoParamRef, type MongoValue } from '@internal/mongo-value';

/**
 * Whether `filter`, which names stored names, gives the `_id` of the document an upsert inserts, so that no generated id may be sent: MongoDB copies the one `_id` every match must have, and refuses an upsert that sets another. It reads `$in` with one value and `$or` with one branch as the equality they are. `$all` does not count, because its values are sent unencoded: one could be stored as another BSON type than the id has, or be a pattern. MongoDB then refuses the generated id beside it. False does not mean that the filter leaves `_id` out.
 */
export function fixesDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID && isOneEncodedValue(filter.op, filter.value);
    case 'and':
      return filter.exprs.some(fixesDocumentId);
    case 'or':
      return filter.exprs.length === 1 && filter.exprs.every(fixesDocumentId);
    default:
      return false;
  }
}

/** Whether `filter`, which names stored names, compares `_id` with null through an operator whose value MongoDB can copy into the document an upsert inserts. */
export function matchesNullDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID && copiedValues(filter.op, filter.value).some(isNull);
    case 'and':
    case 'or':
      return filter.exprs.some(matchesNullDocumentId);
    default:
      return false;
  }
}

function isOneEncodedValue(op: string, value: MongoValue): boolean {
  return op === '$eq' || (op === '$in' && Array.isArray(value) && value.length === 1);
}

function copiedValues(op: string, value: MongoValue): readonly MongoValue[] {
  if (op === '$eq') return [value];
  return (op === '$in' || op === '$all') && Array.isArray(value) ? value : [];
}

function isNull(value: MongoValue): boolean {
  return value === null || (value instanceof MongoParamRef && value.value === null);
}
