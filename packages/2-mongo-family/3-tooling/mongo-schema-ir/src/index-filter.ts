import { bsonClassTag, documentEntries } from '@internal/mongo-value';
import {
  type BsonLibrary,
  fromExtendedJson,
  toExtendedJson,
} from '@internal/mongo-value/extended-json';
import { extendedJsonKeyOf } from '@internal/mongo-value/stored-values';

const LITERAL = '$literal';

function isDocument(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null || bsonClassTag(value) === 'DBRef';
}

function hasOnlyLiteralKey(document: object): boolean {
  return Object.keys(document).join() === LITERAL;
}

/** The object that `{ $literal: … }` stands for, or `undefined` for any other value. */
function literalObjectIn(value: object): object | undefined {
  if (!isDocument(value) || !hasOnlyLiteralKey(value)) return undefined;
  const literal: unknown = Reflect.get(value, LITERAL);
  return typeof literal === 'object' && literal !== null ? literal : undefined;
}

function schemaValue(value: unknown, objectsAreLiteral: boolean): unknown {
  if (Array.isArray(value)) return value.map((entry) => schemaValue(entry, objectsAreLiteral));
  if (typeof value !== 'object' || value === null || !isDocument(value)) {
    const stored = toExtendedJson(value);
    return stored.ok ? stored.value.json : value;
  }
  const hasExtendedJsonKey = extendedJsonKeyOf(value) !== undefined;
  if (hasExtendedJsonKey && !objectsAreLiteral) return value;
  const document = Object.fromEntries(
    documentEntries(value).map(([key, entry]) => [key, schemaValue(entry, objectsAreLiteral)]),
  );
  return hasExtendedJsonKey || hasOnlyLiteralKey(document) ? { [LITERAL]: document } : document;
}

function schemaFilter(
  filter: Readonly<Record<string, unknown>>,
  objectsAreLiteral: boolean,
): Record<string, unknown> {
  return Object.fromEntries(
    documentEntries(filter).map(([key, value]) => [key, schemaValue(value, objectsAreLiteral)]),
  );
}

/**
 * The filter of an index that the server returned, in the form a `MongoSchemaIndex` holds, so that it can be compared with a contract's: a BSON value as Extended JSON, and an ordinary object that looks like Extended JSON as `{ $literal: … }`. A value Extended JSON does not hold, such as a date outside the range of JavaScript, stays as it is.
 */
export function schemaIndexFilter(
  filter: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return schemaFilter(filter, true);
}

/** The filter of an index in a contract whose filters hold BSON values, in the form a `MongoSchemaIndex` holds. */
export function schemaIndexFilterOfContract(
  filter: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return schemaFilter(filter, false);
}

/**
 * The filter of a `MongoSchemaIndex` as MongoDB takes it: with its BSON values, and with each `{ $literal: … }` as the ordinary object it stands for. The caller passes the BSON library that builds the values, as for `fromExtendedJson`.
 */
export function indexFilterValues(
  filter: Readonly<Record<string, unknown>>,
  bson: BsonLibrary,
): Record<string, unknown> {
  const membersOf = (document: object) =>
    Object.fromEntries(Object.entries(document).map(([key, value]) => [key, valueIn(value)]));
  const valueIn = (stored: unknown): unknown => {
    if (Array.isArray(stored)) return stored.map(valueIn);
    if (typeof stored !== 'object' || stored === null || !isDocument(stored)) return stored;
    const literal = literalObjectIn(stored);
    if (literal !== undefined) return membersOf(literal);
    if (extendedJsonKeyOf(stored) === undefined) return membersOf(stored);
    const value = fromExtendedJson(stored, bson);
    return value.ok ? value.value : stored;
  };
  return membersOf(filter);
}
