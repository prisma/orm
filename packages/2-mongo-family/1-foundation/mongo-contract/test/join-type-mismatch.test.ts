import { describe, expect, it } from 'vitest';
import { mongoTypeLookups } from '../src/fake-type-lookups';
import { joinTypeMismatchOf } from '../src/join-type-mismatch';
import { scalarField, voField } from './derive-json-schema-helpers';

const mismatch = (local: string, target: string) =>
  joinTypeMismatchOf(scalarField(local), scalarField(target), mongoTypeLookups);

describe('joinTypeMismatchOf', () => {
  it.each([
    ['one BSON type', 'mongo/string@1', 'mongo/string@1'],
    ['one BSON type under two codecs', 'mongo/objectId@1', 'custom/oid@2'],
    ['an int and a long', 'mongo/int32@1', 'mongo/int64@1'],
    ['a double and a decimal', 'mongo/double@1', 'mongo/decimal128@1'],
    ['a number and a codec of several types', 'mongo/double@1', 'test/int-or-long@1'],
    ['text and Json, which can hold text', 'mongo/string@1', 'mongo/json@1'],
    ['an ObjectId and Bson, which can hold any value', 'mongo/objectId@1', 'mongo/bson@1'],
    ['a codec stored as an array of unknown elements', 'mongo/vector@1', 'mongo/objectId@1'],
    ['a codec that can store an array or text', 'test/text-or-list@1', 'mongo/objectId@1'],
    ['Json, which can hold an array', 'mongo/json@1', 'mongo/objectId@1'],
    ['a symbol and text', 'test/symbol@1', 'mongo/string@1'],
    ['two UUIDs', 'mongo/uuid@1', 'mongo/uuid@1'],
    ['a UUID and binary of any subtype', 'mongo/uuid@1', 'test/any-binary@1'],
    ['a codec no pack provides', 'unknown/codec@1', 'mongo/objectId@1'],
  ])('finds none for %s, in either direction', (_case, local, target) => {
    expect(mismatch(local, target)).toBeUndefined();
    expect(mismatch(target, local)).toBeUndefined();
  });

  it.each([
    ['text and an ObjectId', 'mongo/string@1', 'mongo/objectId@1', ['string'], ['objectId']],
    ['text and a number', 'mongo/string@1', 'mongo/int32@1', ['string'], ['int']],
    [
      'two codecs that share only null',
      'test/number-or-null@1',
      'mongo/objectId@1',
      ['int'],
      ['objectId'],
    ],
  ])('gives the types of %s', (_case, local, target, localTypes, targetTypes) => {
    expect(mismatch(local, target)).toEqual({ localTypes, targetTypes });
    expect(mismatch(target, local)).toEqual({ localTypes: targetTypes, targetTypes: localTypes });
  });

  it('gives the binary subtypes of a UUID and bytes, and the plain type', () => {
    const binary = { localTypes: ['binData'], targetTypes: ['binData'] };
    expect(mismatch('mongo/uuid@1', 'mongo/binary@1')).toEqual({
      ...binary,
      localBinarySubtype: 4,
      targetBinarySubtype: 0,
    });
    expect(mismatch('mongo/binary@1', 'mongo/uuid@1')).toEqual({
      ...binary,
      localBinarySubtype: 0,
      targetBinarySubtype: 4,
    });
  });

  it('gives no binary subtype when only one field has a fixed one', () => {
    expect(mismatch('mongo/uuid@1', 'mongo/objectId@1')).toEqual({
      localTypes: ['binData'],
      targetTypes: ['objectId'],
    });
  });

  it('treats a value object as an object', () => {
    const key = voField('Key');
    expect(joinTypeMismatchOf(key, scalarField('mongo/string@1'), mongoTypeLookups)).toEqual({
      localTypes: ['object'],
      targetTypes: ['string'],
    });
    expect(joinTypeMismatchOf(key, voField('Key'), mongoTypeLookups)).toBeUndefined();
    expect(joinTypeMismatchOf(key, scalarField('mongo/json@1'), mongoTypeLookups)).toBeUndefined();
  });
});
