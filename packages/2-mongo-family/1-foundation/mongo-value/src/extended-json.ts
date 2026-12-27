import type { Result } from '@internal/utils/result';
import { bitsOf, isInt32, signed64Of } from './bits';
import { bsonClassTag, child, constructorName, hasToJson, isPlainObject } from './bson-walk';
import { base64Of, bytesOfBinary } from './bytes';
import { hasUsualDecimal128Bytes } from './decimal128-form';
import {
  checkBsonTag,
  checkKey,
  checkLeaf,
  checkText,
  codeInsteadOf,
  dateForm,
  doubleForm,
  extendedJsonKeyOf,
  isInt64,
  isLeafForm,
  KEY_MEANINGS,
  longForm,
  numberForm,
} from './extended-json-form';
import { type ExtendedJsonRefusal, refuse, resultOf } from './extended-json-refusal';
import { MongoParamRef } from './param-ref';
import { isMongoPreparedParamRef } from './prepared-param-ref';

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

const REGULAR_EXPRESSION_FLAGS = new Set('ims');

function sortedOptions(options: string): string {
  return [...options].sort().join('');
}

function regularExpressionForm(pattern: string, options: string, path: string): object {
  checkText(pattern, path);
  if (pattern.includes('\0')) {
    refuse(
      path,
      'a regular expression with a NUL character',
      'write the pattern without it, since BSON has no such pattern',
    );
  }
  return { $regularExpression: { pattern, options: sortedOptions(options) } };
}

function writeRegExp(value: RegExp, path: string): object {
  const unsupported = [...value.flags].find((flag) => !REGULAR_EXPRESSION_FLAGS.has(flag));
  return unsupported === undefined
    ? regularExpressionForm(value.source, value.flags, path)
    : refuse(
        path,
        `a regular expression with the flag "${unsupported}"`,
        'write the expression without it, since only the flags i, m and s mean the same in MongoDB',
      );
}

function writeDate(date: Date, path: string): object {
  return Number.isNaN(date.getTime())
    ? refuse(path, 'an invalid date', 'write a valid date instead')
    : dateForm(date);
}

function binaryForm(bytes: Uint8Array, subType: number): object {
  return {
    $binary: { base64: base64Of(bytes), subType: subType.toString(16).padStart(2, '0') },
  };
}

type Writer = (value: object, path: string) => unknown;

function textMember(value: object, key: string, path: string): string | undefined {
  const text: unknown = Reflect.get(value, key);
  if (typeof text !== 'string') return undefined;
  checkText(text, path);
  return text;
}

function toText(value: object): string {
  return typeof Reflect.get(value, 'toString') === 'function' ? String(value) : '';
}

function writeDecimal128(value: object, path: string): unknown {
  const text = toText(value);
  const bytes: unknown = Reflect.get(value, 'bytes');
  if (!(bytes instanceof Uint8Array)) return undefined;
  if (!hasUsualDecimal128Bytes(bytes)) {
    refuse(
      path,
      `a Decimal128 whose bytes are not the usual ones for ${text}`,
      `write new Decimal128("${text}") instead`,
    );
  }
  return { $numberDecimal: text };
}

/** How each class of `bson` is written, from its fields: its tag tells the class, so the class itself is not needed. A value that lacks them gives `undefined`, or a form that `isLeafForm` refuses. */
const WRITERS: ReadonlyMap<string, Writer> = new Map<string, Writer>([
  ['ObjectId', (value) => ({ $oid: toText(value) })],
  ['Decimal128', writeDecimal128],
  [
    'Int32',
    (value) => {
      const number: unknown = Reflect.get(value, 'value');
      return isInt32(number) ? number + 0 : undefined;
    },
  ],
  [
    'Double',
    (value) => {
      const number: unknown = Reflect.get(value, 'value');
      return typeof number === 'number' ? doubleForm(number) : undefined;
    },
  ],
  [
    'Long',
    (value) => {
      const bits = bitsOf(value);
      return bits && longForm(signed64Of(bits));
    },
  ],
  [
    'Timestamp',
    (value) => {
      const bits = bitsOf(value);
      return bits && { $timestamp: { t: bits.high >>> 0, i: bits.low >>> 0 } };
    },
  ],
  [
    'Binary',
    (value) => {
      const bytes = bytesOfBinary(value);
      const subType: unknown = Reflect.get(value, 'sub_type');
      return bytes && typeof subType === 'number' ? binaryForm(bytes, subType) : undefined;
    },
  ],
  [
    'BSONRegExp',
    (value, path) => {
      const pattern = textMember(value, 'pattern', path);
      const options = textMember(value, 'options', path);
      return pattern === undefined || options === undefined
        ? undefined
        : regularExpressionForm(pattern, options, path);
    },
  ],
  ['BSONSymbol', (value, path) => ({ $symbol: textMember(value, 'value', path) })],
  ['MinKey', () => ({ $minKey: 1 })],
  ['MaxKey', () => ({ $maxKey: 1 })],
]);

function writeCode(value: object, path: string, writing: Writing): object {
  const code = textMember(value, 'code', path);
  const scope: unknown = Reflect.get(value, 'scope');
  return scope === undefined || scope === null
    ? { $code: code }
    : { $code: code, $scope: write(scope, child(path, '$scope'), writing) };
}

function writeBsonInstance(value: object, tag: string, path: string, writing: Writing): unknown {
  if (tag === 'DBRef') {
    return refuse(
      path,
      'a DBRef',
      'write the document { $ref: "…", $id: … } instead, with its $db and other fields if it has them',
    );
  }
  const writer = WRITERS.get(tag);
  if (writer === undefined && tag !== 'Code') {
    return refuse(
      path,
      `a value of the class ${tag}`,
      `write a BSON value instead, and ${BSON_IMPORT}`,
    );
  }
  const json = writer === undefined ? writeCode(value, path, writing) : writer(value, path);
  if (typeof json === 'number') return json;
  const key = typeof json === 'object' && json !== null ? extendedJsonKeyOf(json) : undefined;
  return key !== undefined && isLeafForm(Object(json), key)
    ? json
    : refuse(
        path,
        `a value tagged ${tag} that lacks what the class of bson holds`,
        `write ${WRITTEN_BY_TAG.get(tag) ?? 'a value'} instead, and ${BSON_IMPORT}`,
      );
}

const WRITTEN_BY_TAG: ReadonlyMap<string, string> = new Map(
  [...KEY_MEANINGS.values()].map(({ code }) => [/(?:new )?(\w+)/.exec(code)?.[1] ?? '', code]),
);

function writeObject(value: object, path: string, writing: Writing): unknown {
  const tag = bsonClassTag(value);
  if (tag !== undefined) return writeBsonInstance(value, tag, path, writing);
  if (value instanceof Date) return writeDate(value, path);
  if (value instanceof RegExp) return writeRegExp(value, path);
  if (value instanceof Uint8Array) return binaryForm(value, 0);
  if (value instanceof MongoParamRef) {
    return refuse(
      path,
      'a value that waits for the codec of its field (a MongoParamRef)',
      'write the value as MongoDB stores it instead, such as new ObjectId("…") for an id',
    );
  }
  if (isMongoPreparedParamRef(value)) {
    return refuse(path, 'a placeholder of a prepared statement', 'write the value itself instead');
  }
  if (Reflect.get(value, '_isBigNumber') === true) {
    return refuse(path, 'a BigNumber', 'write new Decimal128(value.toFixed()) instead');
  }
  return refuse(
    path,
    `a value of the class ${constructorName(value)}`,
    `write a plain document or a BSON value instead; for a BSON value, ${BSON_IMPORT}`,
  );
}

/** Refuses a document or an array whose own `toJSON` would make `JSON.stringify` write something else than its members. */
function refuseToJson(value: object, path: string): void {
  if (hasToJson(value)) {
    refuse(path, 'a document or an array with a toJSON method', 'write it without that method');
  }
}

function writeMembers(value: object, path: string, writing: Writing): unknown {
  refuseToJson(value, path);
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
    // By index and not by iterator, since `JSON.stringify` reads an array that way.
    written = Array.from({ length: value.length }, (_, index) =>
      index in value
        ? member(index, value[index])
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
  switch (typeof value) {
    case 'string':
      checkText(value, path);
      return value;
    case 'boolean':
      return value;
    case 'number': {
      const json = numberForm(value);
      return typeof json === 'number' ? json : converted(() => json, path, writing);
    }
    case 'bigint':
      return isInt64(value)
        ? converted(() => longForm(value), path, writing)
        : refuse(
            path,
            `the bigint ${value}, which does not fit in 64 bits`,
            'write new Decimal128("…") instead',
          );
    case 'object':
      break;
    case 'undefined':
      return refuse(
        path,
        'undefined',
        'write the value that is missing, since without it the operation would mean something else',
        'undefined',
      );
    default:
      return refuse(path, `a ${typeof value}`, 'write a BSON value instead');
  }
  if (value === null) return value;
  if (Array.isArray(value)) return writeMembers(value, path, writing);
  if (!isPlainObject(value)) {
    return converted(() => writeObject(value, path, writing), path, writing);
  }
  checkBsonTag(value, path);
  const key = extendedJsonKeyOf(value);
  if (key === undefined) return writeMembers(value, path, writing);
  if (writing.mayBeStored) {
    refuseToJson(value, path);
    checkLeaf(value, key, path);
    writing.holdsExtendedJson = true;
    return value;
  }
  if (/(?:^|\.)\$jsonSchema\.(?:.+\.)?properties$/.test(path)) {
    return refuse(
      path,
      `a field with the name "${key}", which Prisma cannot store`,
      'give the field another stored name, since Extended JSON gives this one a meaning',
      'fieldName',
    );
  }
  return refuse(
    path,
    `a document with the key "${key}", which MongoDB does not read as ${KEY_MEANINGS.get(key)?.value}`,
    `write ${codeInsteadOf(value, key)} instead`,
    'extendedJsonKey',
  );
}

function converted(write: () => unknown, path: string, writing: Writing): unknown {
  writing.converted ??= path;
  const json = write();
  if (typeof json !== 'number') writing.holdsExtendedJson = true;
  return json;
}

/**
 * Writes a value as JSON, and needs no BSON library: what JSON holds exactly as it is, and any other BSON value as MongoDB Extended JSON v2, a date in its readable form and every other type in its canonical form. One BSON value has one written form: an `Int32`, or a `Double` that the driver stores like the plain number, is written as that number. A value no BSON type holds is refused, and so is a document with a key of Extended JSON, unless `mayBeStored` says the value can hold documents this function wrote before.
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
