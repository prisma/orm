import { blindCast } from '@internal/utils/casts';
import { notOk, ok, type Result } from '@internal/utils/result';
import {
  Binary,
  BSONRegExp,
  Code,
  Decimal128,
  type Document,
  Double,
  EJSON,
  type Int32,
} from 'bson';
import { BSON_MAJOR, createdByBsonMajor } from './bson-version';
import { bsonClassTag, bsonTypeTag, child, constructorName, isPlainObject } from './bson-walk';

/** Each key Extended JSON gives a meaning, with what to write in its place in code. */
const WRITTEN_AS: ReadonlyMap<string, string> = new Map([
  ['$oid', 'new ObjectId("…")'],
  ['$date', 'new Date("…")'],
  ['$numberInt', 'new Int32(…)'],
  ['$numberLong', 'Long.fromString("…")'],
  ['$numberDouble', 'new Double(…)'],
  ['$numberDecimal', 'new Decimal128("…")'],
  ['$binary', 'new Binary(bytes, subType)'],
  ['$timestamp', 'new Timestamp({ t: …, i: … })'],
  ['$regularExpression', 'new BSONRegExp("pattern", "options")'],
  ['$code', 'new Code("…")'],
  ['$symbol', 'new BSONSymbol("…")'],
  ['$minKey', 'new MinKey()'],
  ['$maxKey', 'new MaxKey()'],
  ['$uuid', 'new UUID("…")'],
]);

const BSON_CLASSES: ReadonlySet<string> = new Set([
  'ObjectId',
  'Long',
  'Decimal128',
  'Binary',
  'BSONRegExp',
  'Timestamp',
  'Int32',
  'Double',
  'Code',
  'MinKey',
  'MaxKey',
  'BSONSymbol',
]);

const INT32 = { min: -(2 ** 31), max: 2 ** 31 - 1 };

const INT64 = { min: -(2n ** 63n), max: 2n ** 63n - 1n };

/** The first instant after the years ISO 8601 text holds without a sign, which end with 9999. */
const YEAR_10000 = Date.UTC(10_000, 0, 1);

/** Why a value cannot be written or read, and where it is. */
export interface ExtendedJsonRefusal {
  /** The path of the value from the value given, such as `$set.at`; empty for the value itself. */
  readonly path: string;
  /** What is there, such as `undefined` or `a DBRef`. */
  readonly found: string;
  /** What to write instead. */
  readonly fix: string;
  /** Whether a document has a key of Extended JSON, which stored documents have too. */
  readonly extendedJsonKey: boolean;
}

class Refused extends Error {
  constructor(readonly refusal: ExtendedJsonRefusal) {
    super(refusal.found);
  }
}

function refuse(path: string, found: string, fix: string, extendedJsonKey = false): never {
  throw new Refused({ path, found, fix, extendedJsonKey });
}

function resultOf<T>(run: () => T): Result<T, ExtendedJsonRefusal> {
  try {
    return ok(run());
  } catch (error) {
    if (error instanceof Refused) return notOk(error.refusal);
    throw error;
  }
}

export interface ExtendedJsonWritten {
  /** The value in stored form: the one given when it needed no change. */
  readonly json: unknown;
  /** Whether `json` holds a value in Extended JSON. */
  readonly holdsExtendedJson: boolean;
  /** The path of the first value that was changed, into Extended JSON or into a plain number, if one was. */
  readonly converted: string | undefined;
}

interface Writing {
  /** Whether a document with a key of Extended JSON is one written before, rather than a mistake. */
  readonly mayBeStored: boolean;
  readonly ancestors: Set<object>;
  holdsExtendedJson: boolean;
  converted: string | undefined;
}

const BSON_IMPORT = 'import the class from "@prisma/orm-mongo/bson"';

function extendedJsonKeyOf(document: object): string | undefined {
  return Object.keys(document).find((key) => WRITTEN_AS.has(key));
}

function serialized(value: unknown, path: string): unknown {
  try {
    return EJSON.serialize(value, { relaxed: false });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return refuse(
      path,
      `a value MongoDB cannot store (${reason})`,
      'write a value of a BSON type instead',
    );
  }
}

function writeLong(value: bigint): object {
  return { $numberLong: value.toString() };
}

function writeNumber(value: number): object | undefined {
  return Number.isFinite(value) && !Object.is(value, -0)
    ? undefined
    : { $numberDouble: Object.is(value, -0) ? '-0.0' : String(value) };
}

/** Whether the driver stores a JavaScript number as a `double`: it stores a whole number that fits in 32 bits as an `int`. */
function isStoredAsDouble(value: number): boolean {
  return !(Number.isInteger(value) && value >= INT32.min && value <= INT32.max);
}

/** Refuses text that BSON does not hold as it is: the driver writes half of a surrogate pair as U+FFFD, so two texts would be one value. */
function checkText(text: string, path: string): void {
  if (/\p{Surrogate}/u.test(text)) {
    refuse(
      path,
      `the text ${JSON.stringify(text)}, which has half of a surrogate pair`,
      'write text that is valid Unicode instead',
    );
  }
}

function checkKey(key: string, path: string): void {
  checkText(key, path);
  if (key.includes('\0')) {
    refuse(
      path,
      'a key with a NUL character',
      'write a key without it, since BSON has no such key',
    );
  }
}

function writeDate(date: Date, path: string): object {
  const time = date.getTime();
  if (Number.isNaN(time)) return refuse(path, 'an invalid date', 'write a valid date instead');
  if (time < 0 || time >= YEAR_10000) return { $date: writeLong(BigInt(time)) };
  return { $date: date.toISOString().replace('.000Z', 'Z') };
}

const REGULAR_EXPRESSION_FLAGS = new Set('ims');

function writeRegExp(value: RegExp, path: string): unknown {
  const unsupported = [...value.flags].find((flag) => !REGULAR_EXPRESSION_FLAGS.has(flag));
  if (unsupported !== undefined) {
    return refuse(
      path,
      `a regular expression with the flag "${unsupported}"`,
      'write the expression without it, since only the flags i, m and s mean the same in MongoDB',
    );
  }
  checkText(value.source, path);
  return bsonJson(() => new BSONRegExp(value.source, value.flags), path);
}

/** The canonical form of the BSON value `build` returns, refusing one its own class refuses. */
function bsonJson(build: () => unknown, path: string): unknown {
  let value: unknown;
  try {
    value = build();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return refuse(path, `a value MongoDB cannot store (${reason})`, 'write a value it can store');
  }
  return serialized(value, path);
}

function writeBsonInstance(value: object, tag: string, path: string, writing: Writing): unknown {
  if (tag === 'DBRef') {
    return refuse(path, 'a DBRef', 'write the document { $ref: "…", $id: … } instead');
  }
  if (!BSON_CLASSES.has(tag)) {
    return refuse(
      path,
      `a value of the class ${tag}`,
      `write a BSON value instead, and ${BSON_IMPORT}`,
    );
  }
  if (!createdByBsonMajor(value)) {
    return refuse(
      path,
      `a value of the class ${tag} that bson ${String(BSON_MAJOR)} did not make`,
      `${BSON_IMPORT}, which has the version Prisma uses`,
    );
  }
  switch (tag) {
    case 'Decimal128': {
      const text = String(value);
      const { bytes } = blindCast<Decimal128, 'the tag says which bson class it is'>(value);
      const same = Decimal128.fromString(text).bytes.every((byte, index) => byte === bytes[index]);
      return same
        ? serialized(value, path)
        : refuse(
            path,
            `a Decimal128 whose bytes are not the usual ones for ${text}`,
            `write new Decimal128("${text}") instead`,
          );
    }
    case 'BSONSymbol':
      checkText(String(value), path);
      return serialized(value, path);
    case 'BSONRegExp':
      checkText(String(Reflect.get(value, 'pattern')), path);
      return serialized(value, path);
    case 'Long':
      return writeLong(BigInt.asIntN(64, BigInt(String(value))));
    case 'Binary': {
      const binary = blindCast<Binary, 'the tag says which bson class it is'>(value);
      return bsonJson(() => new Binary(binary.value(), binary.sub_type), path);
    }
    case 'Code': {
      const { code, scope } = blindCast<Code, 'the tag says which bson class it is'>(value);
      checkText(code, path);
      return scope == null
        ? { $code: code }
        : { $code: code, $scope: write(scope, child(path, '$scope'), writing) };
    }
    default:
      return serialized(value, path);
  }
}

/** The JavaScript number that the driver stores exactly as it stores an `Int32` or a `Double`, if there is one, so that one BSON value has one written form. */
function plainNumberOf(value: object): number | undefined {
  const tag = bsonClassTag(value);
  if ((tag !== 'Int32' && tag !== 'Double') || !createdByBsonMajor(value)) return undefined;
  const number = blindCast<Int32 | Double, 'the tag says which bson class it is'>(value).value;
  if (tag === 'Int32') return number;
  return writeNumber(number) === undefined && isStoredAsDouble(number) ? number : undefined;
}

function writeObject(value: object, path: string, writing: Writing): unknown {
  const tag = bsonTypeTag(value);
  if (tag !== undefined) return writeBsonInstance(value, tag, path, writing);
  if (value instanceof Date) return writeDate(value, path);
  if (value instanceof RegExp) return writeRegExp(value, path);
  if (value instanceof Uint8Array) return serialized(new Binary(value), path);
  return refuse(
    path,
    `a value of the class ${constructorName(value)}`,
    `write a plain document or a BSON value instead; for a BSON value, ${BSON_IMPORT}`,
  );
}

function writeMembers(value: object, path: string, writing: Writing): unknown {
  if (writing.ancestors.has(value)) {
    return refuse(path, 'a circular reference', 'write a document that does not contain itself');
  }
  writing.ancestors.add(value);
  let changed = false;
  const member = (key: string | number, entry: unknown) => {
    const written = write(entry, child(path, key), writing);
    changed ||= written !== entry && !Object.is(written, entry);
    return written;
  };
  let written: unknown;
  if (Array.isArray(value)) {
    written = Array.from(value, (entry: unknown, index) =>
      index in value
        ? member(index, entry)
        : refuse(child(path, index), 'a hole in a sparse array', 'write null instead'),
    );
  } else {
    written = Object.fromEntries(
      Object.entries(value).map(([key, entry]) => {
        checkKey(key, child(path, key));
        return [key, member(key, entry)];
      }),
    );
  }
  writing.ancestors.delete(value);
  return changed ? written : value;
}

function write(value: unknown, path: string, writing: Writing): unknown {
  const converted = (json: () => unknown) => {
    writing.holdsExtendedJson = true;
    writing.converted ??= path;
    return json();
  };
  switch (typeof value) {
    case 'string':
      checkText(value, path);
      return value;
    case 'boolean':
      return value;
    case 'number': {
      const json = writeNumber(value);
      return json === undefined ? value : converted(() => json);
    }
    case 'bigint':
      if (value < INT64.min || value > INT64.max) {
        return refuse(
          path,
          `the bigint ${value}, which does not fit in 64 bits`,
          'write new Decimal128("…") instead',
        );
      }
      return converted(() => writeLong(value));
    case 'object':
      break;
    case 'undefined':
      return refuse(path, 'undefined', 'leave the key out, or write null');
    default:
      return refuse(path, `a ${typeof value}`, 'write a BSON value instead');
  }
  if (value === null) return value;
  if (Array.isArray(value)) return writeMembers(value, path, writing);
  const number = plainNumberOf(value);
  if (number !== undefined) {
    writing.converted ??= path;
    return number;
  }
  if (!isPlainObject(value) || bsonTypeTag(value) !== undefined) {
    return converted(() => writeObject(value, path, writing));
  }
  const key = extendedJsonKeyOf(value);
  if (key === undefined) return writeMembers(value, path, writing);
  if (writing.mayBeStored) {
    readLeaf(value, key, path);
    writing.holdsExtendedJson = true;
    return value;
  }
  return refuse(
    path,
    `a document with the key "${key}", which MongoDB would store as a subdocument`,
    `write ${WRITTEN_AS.get(key)} instead`,
    true,
  );
}

/**
 * Writes a value as JSON: what JSON holds exactly as it is, and any other BSON value as MongoDB Extended JSON v2, a date in its readable form and every other type in its canonical form. One BSON value has one written form: an `Int32`, or a `Double` that the driver stores like the plain number, is written as that number. A value no BSON type holds is refused, and so is a document with a key of Extended JSON, unless `mayBeStored` says the value can hold documents this function wrote before.
 */
export function toExtendedJson(
  value: unknown,
  options?: { readonly mayBeStored?: boolean },
): Result<ExtendedJsonWritten, ExtendedJsonRefusal> {
  return resultOf(() => {
    const writing: Writing = {
      mayBeStored: options?.mayBeStored === true,
      ancestors: new Set(),
      holdsExtendedJson: false,
      converted: undefined,
    };
    const json = write(value, '', writing);
    return { json, holdsExtendedJson: writing.holdsExtendedJson, converted: writing.converted };
  });
}

function deserialized(json: object): unknown {
  return EJSON.deserialize(
    blindCast<Document, 'an Extended JSON value is an object with one of its keys'>(json),
    { relaxed: false },
  );
}

/** `NaN`, the infinities and `-0` as the JavaScript numbers they are written from, which the driver stores as the same double. */
function withoutDouble(value: unknown): unknown {
  return value instanceof Double && writeNumber(value.value) !== undefined ? value.value : value;
}

/** Reads a document with an Extended JSON key. Only the form `toExtendedJson` writes is accepted: the `bson` library reads others, some of them wrongly (`{ "$numberInt": "abc" }` as 0). */
function readLeaf(json: object, key: string, path: string): unknown {
  let value: unknown;
  try {
    value =
      key === '$code'
        ? new Code(
            String(Reflect.get(json, '$code')),
            Object.hasOwn(json, '$scope')
              ? blindCast<Document, 'the comparison below refuses a scope that is no document'>(
                  read(Reflect.get(json, '$scope'), child(path, '$scope')),
                )
              : null,
          )
        : withoutDouble(deserialized(json));
  } catch (error) {
    if (error instanceof Refused) throw error;
    value = undefined;
  }
  const again = toExtendedJson(value);
  if (!again.ok || JSON.stringify(again.value.json) !== JSON.stringify(json)) {
    return refuse(
      path,
      `${JSON.stringify(json)}, which is not Extended JSON in the form Prisma writes`,
      `write ${WRITTEN_AS.get(key)} in migration.ts`,
      true,
    );
  }
  return value;
}

function read(json: unknown, path: string): unknown {
  if (typeof json === 'string') checkText(json, path);
  if (typeof json !== 'object' || json === null) return json;
  if (Array.isArray(json)) return json.map((entry, index) => read(entry, child(path, index)));
  const key = extendedJsonKeyOf(json);
  if (key !== undefined) return readLeaf(json, key, path);
  return Object.fromEntries(
    Object.entries(json).map(([name, entry]) => {
      checkKey(name, child(path, name));
      return [name, read(entry, child(path, name))];
    }),
  );
}

/** Reads what `toExtendedJson` wrote, and refuses any other form. A regular expression is read as a `BSONRegExp`, since the driver drops JavaScript's `s` flag. */
export function fromExtendedJson(json: unknown): Result<unknown, ExtendedJsonRefusal> {
  return resultOf(() => read(json, ''));
}
