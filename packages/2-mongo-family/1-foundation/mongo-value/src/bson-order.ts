import { compareNumeric } from './bson-numeric';
import { bsonClassTag } from './bson-walk';
import { bytesOfBinary } from './bytes';

function orderOf(left: number, right: number): -1 | 0 | 1 {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/** The first difference between two lists of numbers, by position and then by length. */
function orderOfLists(left: ArrayLike<number>, right: ArrayLike<number>): -1 | 0 | 1 {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index++) {
    const order = orderOf(left[index] ?? 0, right[index] ?? 0);
    if (order !== 0) return order;
  }
  return orderOf(left.length, right.length);
}

function binaryParts(value: object): readonly [subType: number, bytes: Uint8Array] | undefined {
  if (value instanceof Uint8Array) return [0, value];
  if (bsonClassTag(value) !== 'Binary') return undefined;
  return [Number(Reflect.get(value, 'sub_type')), bytesOfBinary(value) ?? new Uint8Array()];
}

/** What MongoDB orders a value by, among values of the same type: the type, and numbers compared one after the other. */
function sortKeyOf(
  value: unknown,
): { readonly type: string; readonly key: ArrayLike<number> } | undefined {
  if (value === null) return { type: 'null', key: [] };
  if (typeof value === 'boolean') return { type: 'boolean', key: [Number(value)] };
  if (typeof value === 'string') return { type: 'string', key: new TextEncoder().encode(value) };
  if (typeof value !== 'object') return undefined;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? undefined : { type: 'date', key: [time] };
  }
  const binary = binaryParts(value);
  if (binary !== undefined) {
    const [subType, bytes] = binary;
    return { type: 'binary', key: [bytes.length, subType, ...bytes] };
  }
  switch (bsonClassTag(value)) {
    case 'BSONSymbol':
      return { type: 'string', key: new TextEncoder().encode(String(value)) };
    case 'ObjectId':
      return { type: 'objectId', key: new TextEncoder().encode(String(value)) };
    case 'Timestamp':
      return {
        type: 'timestamp',
        key: [Number(Reflect.get(value, 't')), Number(Reflect.get(value, 'i'))],
      };
    default:
      return undefined;
  }
}

/**
 * Which of two BSON scalars comes first, as MongoDB's `$gt` and `$lt` order them, or `undefined` when they have no order: MongoDB orders only values of the same type, numbers of any type counting as one. A document, an array, a regular expression, a `Code`, a `MinKey` and a `MaxKey` have no order here.
 */
export function compareBsonScalars(left: unknown, right: unknown): -1 | 0 | 1 | undefined {
  const numeric = compareNumeric(left, right);
  if (numeric !== undefined) return numeric;
  const a = sortKeyOf(left);
  const b = sortKeyOf(right);
  return a !== undefined && b !== undefined && a.type === b.type
    ? orderOfLists(a.key, b.key)
    : undefined;
}
