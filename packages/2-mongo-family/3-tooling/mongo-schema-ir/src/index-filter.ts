import { bsonClassTag, documentEntries } from '@internal/mongo-value';
import { extendedJsonKeyOf, toExtendedJson } from '@internal/mongo-value/extended-json';

const LITERAL = '$literal';

function isDocument(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null || bsonClassTag(value) === 'DBRef';
}

function hasOnlyLiteralKey(document: object): boolean {
  return Object.keys(document).join() === LITERAL;
}

/** The object that `{ $literal: … }` stands for in a schema IR's filter, or `undefined` for any other value. */
export function literalObjectIn(value: object): object | undefined {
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

/**
 * An index's filter as the schema IR holds it, so that two filters are equal exactly when MongoDB holds the same one: a BSON value as Extended JSON, and an ordinary object that looks like Extended JSON as `{ $literal: … }`. The filter holds one kind of the two: `objects: 'literal'` is for a filter read from the server, whose BSON values are instances of their classes, and for a contract whose objects 8.0.1 sent as they are; `objects: 'extendedJson'` is for any other contract. A value Extended JSON does not hold, such as a date outside the range of JavaScript, stays as it is.
 */
export function schemaIndexFilter(
  filter: Readonly<Record<string, unknown>>,
  options: { readonly objects: 'literal' | 'extendedJson' },
): Record<string, unknown> {
  return Object.fromEntries(
    documentEntries(filter).map(([key, value]) => [
      key,
      schemaValue(value, options.objects === 'literal'),
    ]),
  );
}
