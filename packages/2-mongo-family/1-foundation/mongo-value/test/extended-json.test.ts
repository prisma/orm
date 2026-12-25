import * as bson from 'bson';
import {
  Binary,
  BSON,
  BSONRegExp,
  BSONSymbol,
  Code,
  DBRef,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
} from 'bson';
import { describe, expect, it } from 'vitest';
import { mongoshText, typescriptScalarText } from '../src/bson-text';
import { toExtendedJson } from '../src/extended-json';
import { checkExtendedJson } from '../src/extended-json-form';
import { fromExtendedJson as readWith } from '../src/read-extended-json';

const fromExtendedJson = (json: unknown) => readWith(json, bson);

const id = '64b000000000000000000001';

const written: ReadonlyArray<readonly [name: string, value: unknown, json: unknown]> = [
  ['an ObjectId', new ObjectId(id), { $oid: id }],
  ['a date', new Date('2020-01-01T00:00:00Z'), { $date: '2020-01-01T00:00:00Z' }],
  [
    'a date with milliseconds',
    new Date('9999-12-31T23:59:59.999Z'),
    { $date: '9999-12-31T23:59:59.999Z' },
  ],
  ['a date before 1970', new Date(-1), { $date: { $numberLong: '-1' } }],
  [
    'a date after 9999',
    new Date(Date.UTC(10_000, 0, 1)),
    { $date: { $numberLong: '253402300800000' } },
  ],
  ['a Long', new Long(5), { $numberLong: '5' }],
  ['an unsigned Long', Long.MAX_UNSIGNED_VALUE, { $numberLong: '-1' }],
  ['a bigint', 2n ** 63n - 1n, { $numberLong: '9223372036854775807' }],
  ['a Double', new Double(5), { $numberDouble: '5.0' }],
  ['a Decimal128', new Decimal128('1.50'), { $numberDecimal: '1.50' }],
  ['NaN', Number.NaN, { $numberDouble: 'NaN' }],
  ['Infinity', Number.POSITIVE_INFINITY, { $numberDouble: 'Infinity' }],
  ['-Infinity', Number.NEGATIVE_INFINITY, { $numberDouble: '-Infinity' }],
  ['-0', -0, { $numberDouble: '-0.0' }],
  [
    'a Binary',
    new Binary(new Uint8Array([1, 2]), 5),
    { $binary: { base64: 'AQI=', subType: '05' } },
  ],
  ['a Uint8Array', new Uint8Array([1, 2]), { $binary: { base64: 'AQI=', subType: '00' } }],
  [
    'a UUID',
    new UUID('00112233-4455-6677-8899-aabbccddeeff'),
    { $binary: { base64: 'ABEiM0RVZneImaq7zN3u/w==', subType: '04' } },
  ],
  [
    'a Timestamp',
    new Timestamp({ t: 4_000_000_000, i: 2 }),
    { $timestamp: { t: 4_000_000_000, i: 2 } },
  ],
  ['a RegExp', /^a\/b/im, { $regularExpression: { pattern: '^a\\/b', options: 'im' } }],
  ['a RegExp with s', /a.b/s, { $regularExpression: { pattern: 'a.b', options: 's' } }],
  [
    'a BSONRegExp',
    new BSONRegExp('a b', 'xi'),
    { $regularExpression: { pattern: 'a b', options: 'ix' } },
  ],
  ['a Code', new Code('f()'), { $code: 'f()' }],
  [
    'a Code with a scope',
    new Code('f()', { a: new Long(1) }),
    { $code: 'f()', $scope: { a: { $numberLong: '1' } } },
  ],
  ['a BSONSymbol', new BSONSymbol('s'), { $symbol: 's' }],
  ['a MinKey', new MinKey(), { $minKey: 1 }],
  ['a MaxKey', new MaxKey(), { $maxKey: 1 }],
];

function bytesOf(value: unknown): Uint8Array {
  return BSON.serialize({ value });
}

function refusalOf(value: unknown) {
  return toExtendedJson(value).assertNotOk();
}

describe('toExtendedJson', () => {
  it.each(written)('writes %s', (_name, value, json) => {
    expect(toExtendedJson({ a: [value] }).assertOk()).toEqual({
      json: { a: [json] },
      holdsExtendedJson: true,
      converted: 'a.0',
    });
  });

  it.each(written)('keeps the BSON type and value of %s through JSON text', (_name, value) => {
    const text = JSON.stringify(toExtendedJson(value).assertOk().json);
    expect(bytesOf(fromExtendedJson(JSON.parse(text)).assertOk())).toEqual(
      // The driver drops JavaScript's `s` flag, which is what the stored form is for.
      bytesOf(value instanceof RegExp ? new BSONRegExp(value.source, value.flags) : value),
    );
  });

  it('returns the same document when JSON holds all of it', () => {
    const document = {
      n: [1, 1.5, 2 ** 40, null, true, 'a'],
      name: { $regex: '^a', $options: 'i' },
      owner: { $ref: 'users', $id: 1, $db: 'app' },
      __proto__: null,
    };
    const { json, ...rest } = toExtendedJson(document).assertOk();
    expect(json).toBe(document);
    expect(rest).toEqual({ holdsExtendedJson: false, converted: undefined });
  });

  it('writes the members of $regex and $ref documents, and reads them as documents', () => {
    const document = {
      name: { $regex: '^a', $options: 'i' },
      owner: { $ref: 'users', $id: new ObjectId(id) },
      at: { $gt: new Date(0) },
    };
    const { json } = toExtendedJson(document).assertOk();
    expect(json).toEqual({
      name: { $regex: '^a', $options: 'i' },
      owner: { $ref: 'users', $id: { $oid: id } },
      at: { $gt: { $date: '1970-01-01T00:00:00Z' } },
    });
    expect(fromExtendedJson(json).assertOk()).toEqual(document);
  });

  it('keeps a key named __proto__', () => {
    const document: unknown = JSON.parse('{"__proto__":{"a":1},"b":0}');
    Object.assign(Object(document), { b: new Long(1) });
    expect(JSON.stringify(toExtendedJson(document).assertOk().json)).toBe(
      '{"__proto__":{"a":1},"b":{"$numberLong":"1"}}',
    );
  });

  it.each<readonly [value: unknown, json: number]>([
    [new Int32(5), 5],
    [new Int32(-0), 0],
    [new Double(1.5), 1.5],
    [new Double(1e300), 1e300],
    [new Double(2 ** 31), 2 ** 31],
    [new Double(-(2 ** 31) - 1), -(2 ** 31) - 1],
  ])('writes %s as the plain number, which needs no Extended JSON', (value, json) => {
    expect(toExtendedJson({ a: value }).assertOk()).toEqual({
      json: { a: json },
      holdsExtendedJson: false,
      converted: 'a',
    });
  });

  it.each([2 ** 31 - 1, -(2 ** 31)])(
    'keeps the type of the Double %s, an int32 as a number',
    (n) => {
      expect(toExtendedJson(new Double(n)).assertOk().json).toEqual({ $numberDouble: `${n}.0` });
    },
  );

  const circular: Record<string, unknown> = {};
  circular['self'] = circular;
  class Money {}

  it.each<readonly [name: string, value: unknown, found: RegExp, path: string, fix: RegExp]>([
    ['a function', { a: () => 1 }, /^a function$/, 'a', /write a BSON value/],
    ['a symbol', { a: Symbol('s') }, /^a symbol$/, 'a', /write a BSON value/],
    ['a circular reference', circular, /circular reference/, 'self', /does not contain itself/],
    // biome-ignore lint/suspicious/noSparseArray: a hole is what is refused
    ['a sparse array', { a: [1, , 2] }, /hole in a sparse array/, 'a.1', /write null/],
    ['an invalid date', { a: new Date(Number.NaN) }, /an invalid date/, 'a', /a valid date/],
    ['a bigint outside 64 bits', { a: 2n ** 63n }, /does not fit in 64 bits/, 'a', /Decimal128/],
    ['a class', { a: new Money() }, /the class Money/, 'a', /@prisma\/orm-mongo\/bson/],
    [
      'a BigNumber',
      { a: Object.create({ _isBigNumber: true }) },
      /^a BigNumber$/,
      'a',
      /^write new Decimal128\(value\.toFixed\(\)\) instead$/,
    ],
    ['a Map', { a: new Map() }, /the class Map/, 'a', /a plain document/],
    ['another array of numbers', { a: new Float32Array(1) }, /Float32Array/, 'a', /plain document/],
    [
      'a malformed look-alike',
      { a: Object.create({ _bsontype: 'ObjectId' }) },
      /tagged ObjectId that lacks/,
      'a',
      /write new ObjectId\("…"\) instead, and import the class/,
    ],
    [
      'a DBRef',
      { a: new DBRef('b', new ObjectId(id)) },
      /a DBRef/,
      'a',
      /\{ \$ref: "…", \$id: … \}/,
    ],
    ['the flag g', { a: /a/g }, /the flag "g"/, 'a', /only the flags i, m and s/],
    ['the flag u', { a: /a/u }, /the flag "u"/, 'a', /only the flags i, m and s/],
    [
      'half of a surrogate pair',
      { a: 'x\ud800' },
      /half of a surrogate pair/,
      'a',
      /valid Unicode/,
    ],
    ['it in a symbol', { a: new BSONSymbol('\udc00') }, /surrogate/, 'a', /valid Unicode/],
    ['it in code', { a: new Code('\udc00') }, /surrogate/, 'a', /valid Unicode/],
    ['it in a pattern', { a: new BSONRegExp('\udc00') }, /surrogate/, 'a', /valid Unicode/],
    ['a NUL in a key', { 'a\0': 1 }, /a key with a NUL/, 'a\0', /without it/],
    [
      'a second encoding of a Decimal128',
      { a: new Decimal128(new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x7c])) },
      /not the usual ones for NaN/,
      'a',
      /new Decimal128\("NaN"\)/,
    ],
    [
      'a NUL in a pattern',
      { a: new RegExp(String.fromCharCode(0)) },
      /a NUL character/,
      'a',
      /write the pattern without it/,
    ],
  ])('refuses %s', (_name, value, found, path, fix) => {
    expect(refusalOf(value)).toEqual({
      path,
      found: expect.stringMatching(found),
      fix: expect.stringMatching(fix),
      kind: 'other',
    });
  });

  it('refuses a toJSON method that JSON.stringify would call, also on what can be stored already', () => {
    const withToJson = (value: object) =>
      Object.defineProperty(value, 'toJSON', { value: () => ({ amount: 2 }) });
    for (const value of [{ amount: 1 }, [1], { $oid: id }]) {
      expect(
        toExtendedJson({ a: withToJson(value) }, { mayBeStored: true }).assertNotOk(),
      ).toMatchObject({ path: 'a', found: 'a document or an array with a toJSON method' });
    }
  });

  it('refuses a toJSON method inside a value that is stored already', () => {
    const withToJson = (value: object) =>
      Object.defineProperty(value, 'toJSON', { value: () => 'x' });
    for (const value of [
      { $binary: withToJson({ base64: 'AQ==', subType: '00' }) },
      { $date: withToJson({ $numberLong: '-1' }) },
      { $code: 'f()', $scope: withToJson({ a: 1 }) },
      { $code: 'f()', $scope: { a: withToJson({ b: 1 }) } },
      { $code: 'f()', $scope: { a: withToJson([1]) } },
    ]) {
      expect(toExtendedJson(value, { mayBeStored: true }).ok).toBe(false);
      expect(checkExtendedJson(value).ok).toBe(false);
    }
  });

  it('writes the entries JSON.stringify reads, also of an array with an iterator of its own', () => {
    const value = Object.defineProperty([new Date(0)], Symbol.iterator, { value: function* () {} });
    expect(toExtendedJson({ a: value }).assertOk().json).toEqual({
      a: [{ $date: '1970-01-01T00:00:00Z' }],
    });
  });

  it('refuses undefined as a kind of its own', () => {
    expect(refusalOf({ a: undefined })).toEqual({
      path: 'a',
      found: 'undefined',
      fix: 'write the value that is missing, since without it the operation would mean something else',
      kind: 'undefined',
    });
  });

  it.each([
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
  ])('refuses a document with the key %s', (key, instead) => {
    expect(refusalOf({ a: { b: 1, [key]: '1' } })).toEqual({
      path: 'a',
      found: expect.stringContaining(
        `a document with the key "${key}", which MongoDB does not read`,
      ),
      fix: `write ${instead} instead`,
      kind: 'extendedJsonKey',
    });
  });

  it('says to write a number for a $date in milliseconds, since a date does not read them as text', () => {
    expect(refusalOf({ $date: { $numberLong: '1577836800000' } }).fix).toBe(
      'write new Date(…), with the milliseconds since 1970 as a number, instead',
    );
  });

  it('leaves what is stored already as it is, when told that it can be', () => {
    const stored = { a: { $oid: id } };
    expect(toExtendedJson(stored, { mayBeStored: true }).assertOk()).toEqual({
      json: stored,
      holdsExtendedJson: true,
      converted: undefined,
    });
    expect(
      toExtendedJson({ a: { $oid: 'no id' } }, { mayBeStored: true }).assertNotOk(),
    ).toMatchObject({ path: 'a' });
  });
});

describe('fromExtendedJson', () => {
  it.each([
    [{ $numberInt: 'abc' }],
    [{ $numberInt: '5' }],
    [{ $numberDouble: '1.5' }],
    [{ $numberDouble: '2147483648.0' }],
    [{ $numberInt: 5 }],
    [{ $numberLong: '1.5' }],
    [{ $numberDouble: '5' }],
    [{ $oid: 'x' }],
    [{ $oid: id, more: 1 }],
    [{ $date: 'yesterday' }],
    [{ $date: '2020-01-01' }],
    [{ $date: { $numberLong: '0' } }],
    [{ $uuid: '00112233-4455-6677-8899-aabbccddeeff' }],
    [{ $binary: 'AQI=' }],
    [{ $regularExpression: { pattern: 'a', options: 'mi' } }],
    [{ $code: 1 }],
    [{ $code: 'f()', $scope: { $oid: id } }],
    [{ $code: 'f()', $scope: [] }],
    [{ $scope: {}, $code: 'f()' }],
    [{ $timestamp: { t: 1, i: 2 ** 32 } }],
    [{ $date: { $numberLong: '8640000000000001' } }],
    [{ $binary: { base64: 'JwEAAA==', subType: '09' } }],
    [{ $minKey: 2 }],
  ])('refuses %j, which toExtendedJson does not write', (json) => {
    expect(checkExtendedJson({ a: [json] })).toEqual(fromExtendedJson({ a: [json] }));
    expect(fromExtendedJson({ a: [json] }).assertNotOk()).toMatchObject({
      path: 'a.0',
      found: expect.stringContaining('not Extended JSON in the form Prisma writes'),
    });
  });

  it('reads a regular expression as a BSONRegExp', () => {
    expect(fromExtendedJson(toExtendedJson(/a.b/s).assertOk().json).assertOk()).toEqual(
      new BSONRegExp('a.b', 's'),
    );
  });
});

describe('a document the driver takes for a value of its library', () => {
  it.each<readonly [tag: unknown, fields: object]>([
    ['ObjectId', {}],
    ['Long', { low: 5, high: 0 }],
    ['MinKey', {}],
    ['Foo', {}],
    [5, {}],
    [true, {}],
  ])('is refused with the key _bsontype %j', (tag, fields) => {
    const document = { a: { _bsontype: tag, ...fields } };
    expect(toExtendedJson(document)).toEqual(checkExtendedJson(document));
    expect(checkExtendedJson(document).assertNotOk()).toEqual({
      path: 'a',
      found: `a document with the key "_bsontype", ${JSON.stringify(tag)}`,
      fix: 'write the document without that key, which the MongoDB driver keeps for its own classes',
      kind: 'other',
    });
    expect(fromExtendedJson(document)).toEqual(checkExtendedJson(document));
  });

  it('is stored when the key holds null, which the driver stores', () => {
    const document = { _bsontype: null };
    expect(toExtendedJson(document).assertOk().json).toBe(document);
    expect(fromExtendedJson(document).assertOk()).toEqual(document);
  });
});

describe('a field in a $jsonSchema with a name Extended JSON gives a meaning', () => {
  it.each<readonly [path: string, properties: object]>([
    ['$jsonSchema.properties', { properties: { $date: {} } }],
    [
      '$jsonSchema.properties.home.items.properties',
      { properties: { home: { items: { properties: { $date: {} } } } } },
    ],
  ])('is refused as a field name at %s', (path, schema) => {
    expect(refusalOf({ $jsonSchema: schema })).toEqual({
      path,
      found: 'a field with the name "$date", which Prisma cannot store',
      fix: 'give the field another stored name, since Extended JSON gives this one a meaning',
      kind: 'fieldName',
    });
  });
});

describe('checkExtendedJson', () => {
  it('accepts what toExtendedJson writes', () => {
    const document = Object.fromEntries(written.map(([name, value]) => [name, value]));
    const { json } = toExtendedJson(document).assertOk();
    expect(checkExtendedJson(JSON.parse(JSON.stringify(json))).ok).toBe(true);
  });

  it.each([-0, Number.POSITIVE_INFINITY])('refuses the number %s, which JSON loses', (value) => {
    expect(checkExtendedJson({ a: value }).assertNotOk()).toMatchObject({ path: 'a' });
  });
});

describe('a value from another version of bson', () => {
  const tagged = (tag: string, fields: object) =>
    Object.assign(Object.create({ _bsontype: tag }), fields);

  it.each<readonly [value: object, json: unknown]>([
    [tagged('ObjectId', { toString: () => id }), { $oid: id }],
    [tagged('Long', { low: -1, high: -1, unsigned: false }), { $numberLong: '-1' }],
    [tagged('Timestamp', { low: 2, high: 1 }), { $timestamp: { t: 1, i: 2 } }],
    [tagged('Int32', { value: 5 }), 5],
    [tagged('Double', { value: 5 }), { $numberDouble: '5.0' }],
    [
      tagged('Binary', { buffer: Buffer.from([1, 2, 0, 0]), position: 2, sub_type: 0 }),
      { $binary: { base64: 'AQI=', subType: '00' } },
    ],
  ])('is written from its fields: %j', (value, json) => {
    expect(toExtendedJson(value).assertOk().json).toEqual(json);
  });

  it.each([
    'ObjectId',
    'Long',
    'Timestamp',
    'Int32',
    'Double',
    'Decimal128',
    'Binary',
    'BSONRegExp',
    'BSONSymbol',
    'Code',
  ])('is refused when it lacks the fields of a %s', (tag) => {
    expect(refusalOf({ a: tagged(tag, {}) })).toMatchObject({
      path: 'a',
      found: expect.stringContaining(`tagged ${tag} that lacks`),
    });
  });
});

describe('mongoshText', () => {
  it.each<readonly [value: unknown, text: string]>([
    [new ObjectId(id), `ObjectId("${id}")`],
    [new Date(0), 'ISODate("1970-01-01T00:00:00.000Z")'],
    [new Date(-1e14), 'new Date(-100000000000000)'],
    [
      new UUID('00112233-4455-6677-8899-aabbccddeeff'),
      'UUID("00112233-4455-6677-8899-aabbccddeeff")',
    ],
    [new Binary(new Uint8Array([1, 2])), 'BinData(0, "AQI=")'],
    [new Long(5), 'Long("5")'],
    [{ 'a\u2028': '\\\u2029' }, '{"a\\u2028":"\\\\\\u2029"}'],
    [5n, 'Long("5")'],
    [new Int32(5), 'Int32(5)'],
    [new Double(5), 'Double(5)'],
    [new Double(-0), 'Double(-0)'],
    [Number.NaN, 'NaN'],
    [-0, '-0'],
    [new Decimal128('1.5'), 'Decimal128("1.5")'],
    [new Timestamp({ t: 1, i: 2 }), 'Timestamp({ t: 1, i: 2 })'],
    [new BSONRegExp('^a', 'is'), 'BSONRegExp("^a", "is")'],
    [/^a/i, 'BSONRegExp("^a", "i")'],
    [new Code('f()', { a: new Long(1) }), 'Code("f()", {"a":Long("1")})'],
    [new BSONSymbol('s'), 'BSONSymbol("s")'],
    [new MinKey(), 'MinKey()'],
    [new MaxKey(), 'MaxKey()'],
  ])('prints %s as %s', (value, text) => {
    expect(mongoshText(value)).toBe(text);
  });

  it.each(written)('prints the stored form of %s like the value read from it', (_name, value) => {
    const { json } = toExtendedJson({ a: [value], b: new Code('f()', { value }) }).assertOk();
    expect(mongoshText(json, { stored: true })).toBe(
      mongoshText(fromExtendedJson(json).assertOk()),
    );
  });

  it('prints a document with a key of Extended JSON as it is, unless told that it is stored', () => {
    expect(mongoshText({ a: { $oid: id } })).toBe(`{"a":{"$oid":"${id}"}}`);
  });

  it('prints a field named __proto__ so that it stays a field', () => {
    const value = JSON.parse('{"a":[{"__proto__":{"$exists":true}}]}');
    const text = mongoshText(value);
    expect(text).toBe('{"a":[{["__proto__"]:{"$exists":true}}]}');
    expect(new Function(`return ${text}`)()).toEqual(value);
    expect(Object.keys(new Function(`return ${text}`)().a[0])).toEqual(['__proto__']);
  });

  it('prints a DBRef as the document the driver read it from', () => {
    expect(mongoshText({ a: new DBRef('users', new ObjectId(id)) })).toBe(
      `{"a":{"$ref":"users","$id":ObjectId("${id}")}}`,
    );
  });

  it('prints plain JSON as JSON.stringify does', () => {
    const document = { a: [1, 'b"', null, true], c: { $in: [1.5] }, d: undefined };
    expect(mongoshText(document)).toBe(JSON.stringify(document));
  });
});

describe('typescriptScalarText', () => {
  it.each<readonly [value: unknown, text: string | undefined]>([
    [new ObjectId(id), `new ObjectId("${id}")`],
    [new Date(0), 'new Date("1970-01-01T00:00:00.000Z")'],
    [new Long(5), 'Long.fromString("5")'],
    [new Binary(new Uint8Array([1, 2]), 5), 'Binary.createFromBase64("AQI=", 5)'],
    [{ a: 1 }, undefined],
    ['a', undefined],
    [5, undefined],
  ])('prints %s as %s', (value, text) => {
    expect(typescriptScalarText(value)).toBe(text);
  });
});
