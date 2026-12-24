import { InvariantError } from '@internal/utils/invariant-error';

/** A value a document holds, with its BSON type as MongoDB's `$type` names it. */
export interface StoredValue {
  readonly type: string;
  /** The value; an `int` or a `double` as a JavaScript number. */
  readonly value: unknown;
  /** The fields of a value of type `object`. */
  readonly fields?: StoredDocument;
  /** The elements of a value of type `array`. */
  readonly elements?: readonly StoredValue[];
}

/** The fields of a document, or of an object inside one, keyed by the name they are stored under. */
export type StoredDocument = ReadonlyMap<string, StoredValue>;

const TYPE_OF_BSON_CLASS: Readonly<Record<string, string>> = {
  Binary: 'binData',
  BSONRegExp: 'regex',
  BSONSymbol: 'symbol',
  Decimal128: 'decimal',
  Double: 'double',
  Int32: 'int',
  Long: 'long',
  MaxKey: 'maxKey',
  MinKey: 'minKey',
  ObjectId: 'objectId',
  Timestamp: 'timestamp',
};

function objectValue(value: object, entries: Iterable<readonly [string, unknown]>): StoredValue {
  return {
    type: 'object',
    value,
    fields: new Map(Array.from(entries, ([name, field]) => [name, storedValueOf(field)])),
  };
}

function bsonClassValue(value: object, bsonClass: string): StoredValue {
  if (bsonClass === 'DBRef') {
    const database: unknown = Reflect.get(value, 'db');
    return objectValue(value, [
      ['$ref', Reflect.get(value, 'collection')],
      ['$id', Reflect.get(value, 'oid')],
      ...(database === undefined ? [] : [['$db', database] as const]),
      ...Object.entries(Object(Reflect.get(value, 'fields'))),
    ]);
  }
  if (bsonClass === 'Code') {
    const scope: unknown = Reflect.get(value, 'scope');
    return {
      type: scope === null || scope === undefined ? 'javascript' : 'javascriptWithScope',
      value,
    };
  }
  const type = TYPE_OF_BSON_CLASS[bsonClass];
  if (type === undefined) {
    throw new InvariantError(`"${bsonClass}" is no class of a BSON value the MongoDB driver reads`);
  }
  const isNumber = bsonClass === 'Int32' || bsonClass === 'Double';
  return { type, value: isNumber ? Reflect.get(value, 'value') : value };
}

function storedValueOf(value: unknown): StoredValue {
  if (value === null) return { type: 'null', value };
  if (Array.isArray(value)) return { type: 'array', value, elements: value.map(storedValueOf) };
  switch (typeof value) {
    case 'string':
      return { type: 'string', value };
    case 'boolean':
      return { type: 'bool', value };
    case 'undefined':
      return { type: 'undefined', value };
    case 'object': {
      if (value instanceof Date) return { type: 'date', value };
      if (value instanceof RegExp) return { type: 'regex', value };
      if (value instanceof Uint8Array) return { type: 'binData', value };
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype === Object.prototype || prototype === null) {
        return objectValue(value, Object.entries(value));
      }
      return bsonClassValue(value, String(Reflect.get(value, '_bsontype')));
    }
    default:
      throw new InvariantError(
        `A ${typeof value} does not say which BSON type it is stored as; read the document with the driver option promoteValues: false`,
      );
  }
}

/** The fields of a document with their BSON types. Read the document with the MongoDB driver's option `promoteValues: false`, because a JavaScript number does not say whether an `int`, a `long` or a `double` is stored. */
export function storedDocumentOf(document: object): StoredDocument {
  return new Map(Object.entries(document).map(([name, value]) => [name, storedValueOf(value)]));
}
