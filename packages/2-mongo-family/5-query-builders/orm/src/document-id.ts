import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { MongoFilterExpr } from '@internal/mongo-query-ast/execution';
import type { MongoValue } from '@internal/mongo-value';
import { isRegularExpression, plainValueOf } from './given-values';

/**
 * Whether `filter`, which names stored names, is one `_id` and nothing else. MongoDB reads `$in` or `$all` with one value, and `$and` or `$or` with one branch, as the equality they are, and so does this. The same id twice in an `$in` counts as two values here, while MongoDB reads it as one.
 */
export function isOneDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID && isOneId(equalityValues(filter.op, filter.value));
    case 'and':
    case 'or':
      return filter.exprs.length === 1 && filter.exprs.every(isOneDocumentId);
    default:
      return false;
  }
}

/**
 * Whether `filter`, which names stored names, gives the `_id` of the document an upsert inserts, so that no generated id may be sent: MongoDB copies the one `_id` every match must have, and refuses an upsert that sets another. An `$all` does not count: its values are sent unencoded, so MongoDB could store one as another BSON type than the id has. With a generated id beside it, MongoDB refuses the upsert instead. False does not mean that the filter leaves `_id` out.
 */
export function fixesDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'and':
      return filter.exprs.some(fixesDocumentId);
    case 'or':
      return filter.exprs.length === 1 && filter.exprs.every(fixesDocumentId);
    case 'field':
      return filter.op !== '$all' && isOneDocumentId(filter);
    default:
      return false;
  }
}

/** Whether `filter`, which names stored names, compares `_id` with null through an operator whose value MongoDB can copy into the document an upsert inserts. */
export function matchesNullDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
      return filter.field === DOCUMENT_ID && equalityValues(filter.op, filter.value).some(isNull);
    case 'and':
    case 'or':
      return filter.exprs.some(matchesNullDocumentId);
    default:
      return false;
  }
}

function equalityValues(op: string, value: MongoValue): readonly MongoValue[] {
  if (op === '$eq') return [value];
  return (op === '$in' || op === '$all') && Array.isArray(value) ? value : [];
}

/** A pattern or an `$elemMatch` in `$all` is a condition: MongoDB copies nothing from it into a new document. */
function isOneId(values: readonly MongoValue[]): boolean {
  const [value] = values.map(plainValueOf);
  return values.length === 1 && !isRegularExpression(value) && !isElemMatch(value);
}

function isElemMatch(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, '$elemMatch');
}

function isNull(value: MongoValue): boolean {
  return plainValueOf(value) === null;
}
