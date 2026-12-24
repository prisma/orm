import { structuredError } from '@internal/utils/structured-error';

/** A value a document holds, with its BSON type as MongoDB's `$type` names it. An object has `fields` and a list has `elements` in place of `value`, unless it was not read any deeper. */
export interface TypedStoredValue {
  readonly type: string;
  /** The value, with a number JavaScript holds exactly as a JavaScript number. */
  readonly value?: unknown;
  readonly fields?: StoredDocument;
  readonly elements?: readonly TypedStoredValue[];
}

/** The fields of a document, or of an object inside one, keyed by the name they are stored under. */
export type StoredDocument = ReadonlyMap<string, TypedStoredValue>;

/** The value without its BSON types. */
export function plainValueOf({ value, fields, elements }: TypedStoredValue): unknown {
  if (fields !== undefined) {
    return Object.fromEntries([...fields].map(([name, field]) => [name, plainValueOf(field)]));
  }
  return elements === undefined ? value : elements.map(plainValueOf);
}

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

function typedObject(entries: Iterable<readonly [string, unknown]>): TypedStoredValue {
  return {
    type: 'object',
    fields: new Map(Array.from(entries, ([name, field]) => [name, typedValueOf(field)])),
  };
}

/** A `long` that JavaScript cannot hold exactly stays as it is, as the driver leaves it. */
function plainNumber(value: object, bsonClass: string): unknown {
  const number = Number(String(value));
  return bsonClass === 'Long' && !Number.isSafeInteger(number) ? value : number;
}

function bsonClassValue(value: object, bsonClass: string): TypedStoredValue {
  if (bsonClass === 'DBRef') {
    const database: unknown = Reflect.get(value, 'db');
    return typedObject([
      ['$ref', Reflect.get(value, 'collection')],
      ['$id', Reflect.get(value, 'oid')],
      ...(database === undefined ? [] : [['$db', database] as const]),
      ...Object.entries(Object(Reflect.get(value, 'fields'))),
    ]);
  }
  if (bsonClass === 'Code') {
    const scope: unknown = Reflect.get(value, 'scope');
    const hasScope = scope !== null && scope !== undefined;
    return { type: hasScope ? 'javascriptWithScope' : 'javascript', value };
  }
  const type = Object.hasOwn(TYPE_OF_BSON_CLASS, bsonClass)
    ? TYPE_OF_BSON_CLASS[bsonClass]
    : undefined;
  if (type === undefined) throw notRead(`An instance of ${bsonClass}`);
  const isNumber = ['Double', 'Int32', 'Long'].includes(bsonClass);
  return { type, value: isNumber ? plainNumber(value, bsonClass) : value };
}

function notRead(what: string) {
  return structuredError(
    'CONTRACT.ARGUMENT_INVALID',
    `${what} does not say which BSON type is stored. Read the document with the MongoDB driver option promoteValues: false, and pass it as the driver returns it.`,
    { meta: { helperPath: 'storedDocumentOf' } },
  );
}

function typedValueOf(value: unknown): TypedStoredValue {
  if (value === null) return { type: 'null', value };
  if (Array.isArray(value)) return { type: 'array', elements: value.map(typedValueOf) };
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
      return prototype === Object.prototype || prototype === null
        ? typedObject(Object.entries(value))
        : bsonClassValue(value, String(Reflect.get(value, '_bsontype')));
    }
    default:
      throw notRead(`A JavaScript ${typeof value}`);
  }
}

/** The fields of a document with their BSON types. Read the document with the MongoDB driver's option `promoteValues: false`: a JavaScript number does not say whether an `int`, a `long` or a `double` is stored, so one is refused with `CONTRACT.ARGUMENT_INVALID`. */
export function storedDocumentOf(document: object): StoredDocument {
  return new Map(Object.entries(document).map(([name, value]) => [name, typedValueOf(value)]));
}
