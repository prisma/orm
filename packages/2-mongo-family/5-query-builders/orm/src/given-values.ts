import { MongoParamRef, type MongoValue } from '@internal/mongo-value';

/** The value a caller gave, without the reference that carries its codec. */
export function plainValueOf(value: MongoValue): unknown {
  return value instanceof MongoParamRef ? value.value : value;
}

export function isPlainDocument(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** A JavaScript `RegExp` or the `BSONRegExp` of the `bson` package, recognised by its tag because the driver loads its own copy of `bson`. A plain object with a `_bsontype` key is a document. */
export function isRegularExpression(value: unknown): boolean {
  return (
    value instanceof RegExp ||
    (typeof value === 'object' &&
      value !== null &&
      !isPlainDocument(value) &&
      '_bsontype' in value &&
      value._bsontype === 'BSONRegExp')
  );
}
