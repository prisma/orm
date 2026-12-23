import { enumRefusalOf } from '@internal/framework-components/codec';
import { pgJson } from '@internal/target-postgres/data-types';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { hstoreDescriptor } from '../src/core/codecs';
import { hstoreHstore } from '../src/core/data-types';
import hstorePack from '../src/exports/pack';
import hstoreRuntime from '../src/exports/runtime';
import { fromContractJson, toContractJson } from './contract-json';

const ctx = {};
const codec = hstoreDescriptor.factory()({ name: 'attributes' });

/** Keys and values with every character `hstore` text gives a meaning to, and keys an object treats specially. */
const awkward = Object.fromEntries([
  ['quote"d', 'say "hi"'],
  ['back\\slash', 'C:\\temp\\'],
  ['com,ma', 'a, b'],
  ['ar=>row', '"x"=>"y"'],
  [' spa ced ', ' '],
  ['', ''],
  ['NULL', 'NULL'],
  ['null value', null],
  ['ünï 😀', 'line\nbreak\ttab'],
  ['__proto__', 'p'],
  ['constructor', 'c'],
]);

describe('pg/hstore@1', () => {
  it('represents hstore/hstore, compared for equality only, written as a JSON object', () => {
    expect({
      codecId: hstoreDescriptor.codecId,
      dataType: hstoreDescriptor.dataType,
      traits: hstoreDescriptor.traits,
      jsonType: hstoreDescriptor.jsonType,
    }).toEqual({
      codecId: 'pg/hstore@1',
      dataType: 'hstore/hstore',
      traits: ['equality'],
      jsonType: 'object',
    });
  });

  it('writes each pair quoted, escaping quotes and backslashes, and NULL bare', async () => {
    expect(await codec.toWire({ a: '1', 'q"k': 'b\\s', n: null, t: 'NULL' }, ctx)).toBe(
      '"a"=>"1", "q\\"k"=>"b\\\\s", "n"=>NULL, "t"=>"NULL"',
    );
    expect(await codec.toWire({}, ctx)).toBe('');
  });

  it('reads back what it writes, keeping special keys as own properties', async () => {
    const read = await codec.fromWire(await codec.toWire(awkward, ctx), ctx);

    expect(Object.entries(read)).toEqual(Object.entries(awkward));
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
  });

  it.each([
    ['10 MB of plain characters', 'a', 10 * 1024 * 1024],
    ['5 million backslashes', '\\', 5_000_000],
  ])(
    'reads back a value of %s',
    { timeout: timeouts.databaseOperation * 4 },
    async (_label, character, length) => {
      const value = character.repeat(length);
      const read = await codec.fromWire(await codec.toWire({ big: value }, ctx), ctx);

      expect(read['big'] === value).toBe(true);
    },
  );

  it.each([{ a: '1' }, 42, null])('refuses to read %j, which is not text', async (wire) => {
    await expect(Reflect.apply(codec.fromWire, codec, [wire, ctx])).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });
  });

  it('reads an empty hstore as an object with no keys', async () => {
    expect(await codec.fromWire('', ctx)).toEqual({});
  });

  it.each(['a=>1', '"a"=>"1",', '"a"=>"1", ', '"a"=>"1" "b"=>"2"', '"a"', '"a"=>"unterminated'])(
    'refuses %j, which PostgreSQL never prints',
    async (wire) => {
      await expect(codec.fromWire(wire, ctx)).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
      });
    },
  );

  it.each([
    ['a number value', { a: 1 }],
    ['an undefined value', { a: undefined }],
    ['a nested object', { a: {} }],
    ['an array', ['a']],
    ['a Map', new Map([['a', '1']])],
    ['a string', 'a=>1'],
  ])('refuses to write %s', async (_label, value) => {
    await expect(Reflect.apply(codec.toWire, codec, [value, ctx])).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
    });
  });

  it('stores a value in the contract as a JSON object', () => {
    const stored = toContractJson(codec, awkward);

    expect(stored).toEqual(awkward);
    expect(Object.entries(fromContractJson(codec, stored))).toEqual(Object.entries(awkward));
  });

  it('refuses an enum, since no value read back is identical to a member', () => {
    expect(enumRefusalOf(hstoreDescriptor)).toContain('use a text enum');
  });
});

describe('the hstore data type', () => {
  it('is written and reported as hstore', () => {
    expect(hstoreHstore.sql.texts).toEqual([{ text: 'hstore', written: true, catalog: true }]);
  });

  it('takes a JSON document and nothing else', () => {
    expect(Object.keys(hstoreHstore.casts)).toEqual([pgJson.id]);
  });

  it.each([1, 'a=>1', ['a'], { a: 1 }, { a: { b: 'c' } }, null])(
    'refuses %j as a stored value',
    (json) => {
      expect(() => hstoreHstore.fromContract(json, {})).toThrow();
    },
  );
});

describe('the hstore pack', () => {
  it('offers hstore.Hstore, inferred, producing pg/hstore@1', () => {
    expect(hstorePack.authoring.type.hstore.Hstore).toMatchObject({
      kind: 'typeConstructor',
      inferred: true,
      output: { codecId: 'pg/hstore@1' },
    });
  });

  it('registers its data type and codec on both planes, and its types for contract.d.ts', () => {
    expect({
      dataTypes: hstorePack.dataTypes.map((type) => type.id),
      runtimeCodecs: hstoreRuntime.codecs().map((descriptor) => descriptor.codecId),
      codecTypesImport: hstorePack.types.codecTypes.import,
      queryOperationTypesImport: hstorePack.types.queryOperationTypes.import,
    }).toEqual({
      dataTypes: ['hstore/hstore'],
      runtimeCodecs: ['pg/hstore@1'],
      codecTypesImport: {
        package: '@internal/extension-hstore/codec-types',
        named: 'CodecTypes',
        alias: 'HstoreTypes',
      },
      queryOperationTypesImport: {
        package: '@internal/extension-hstore/operation-types',
        named: 'QueryOperationTypes',
        alias: 'HstoreQueryOperationTypes',
      },
    });
  });
});
