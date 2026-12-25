import { describe, expect, it } from 'vitest';
import { typescriptText } from '../src/bson-text';
import { checkExtendedJson, KEY_MEANINGS } from '../src/extended-json-form';
import { exampleExtendedJson, rightExtendedJson } from '../src/extended-json-spelling';

describe('rightExtendedJson', () => {
  it.each<[object, unknown]>([
    [{ $oid: '64B00000000000000000000A' }, { $oid: '64b00000000000000000000a' }],
    [{ $date: '2020-01-01T00:00:00.000Z' }, { $date: '2020-01-01T00:00:00Z' }],
    [{ $date: '2020-01-01T02:00:00+02:00' }, { $date: '2020-01-01T00:00:00Z' }],
    [{ $date: '2020-01-01' }, { $date: '2020-01-01T00:00:00Z' }],
    [{ $date: 1577836800000 }, { $date: '2020-01-01T00:00:00Z' }],
    [{ $date: { $numberLong: '1577836800000' } }, { $date: '2020-01-01T00:00:00Z' }],
    [{ $date: -1 }, { $date: { $numberLong: '-1' } }],
    [{ $numberInt: '5' }, 5],
    [{ $numberLong: 5 }, { $numberLong: '5' }],
    [{ $numberLong: '+05' }, { $numberLong: '5' }],
    [{ $numberDouble: '5' }, { $numberDouble: '5.0' }],
    [{ $numberDouble: '1.5' }, 1.5],
    [{ $numberDecimal: '5e3' }, { $numberDecimal: '5E+3' }],
    [{ $numberDecimal: 1.5 }, { $numberDecimal: '1.5' }],
    [{ $binary: { base64: 'AQI', subType: 4 } }, { $binary: { base64: 'AQI=', subType: '04' } }],
    [{ $binary: 'AQI=', $type: '05' }, { $binary: { base64: 'AQI=', subType: '05' } }],
    [
      { $uuid: '00112233-4455-6677-8899-AABBCCDDEEFF' },
      { $binary: { base64: 'ABEiM0RVZneImaq7zN3u/w==', subType: '04' } },
    ],
    [{ $timestamp: { i: 2, t: 1 } }, { $timestamp: { t: 1, i: 2 } }],
    [
      { $regularExpression: { pattern: 'a', options: 'mi' } },
      { $regularExpression: { pattern: 'a', options: 'im' } },
    ],
    [{ $minKey: true }, { $minKey: 1 }],
  ])('%j is written %j', (document, right) => {
    expect(rightExtendedJson(document)).toStrictEqual(right);
    expect(checkExtendedJson(right).ok).toBe(true);
  });

  it.each<[object]>([
    [{ $oid: '5' }],
    [{ $oid: '64b000000000000000000001', name: 'x' }],
    [{ $date: '2020-01-01T00:00:00' }],
    [{ $date: 'yesterday' }],
    [{ $date: 1.5 }],
    [{ $numberInt: '3000000000' }],
    [{ $numberLong: '9223372036854775808' }],
    [{ $numberLong: 2 ** 53 }],
    [{ $numberDouble: '' }],
    [{ $numberDecimal: 'five' }],
    [{ $numberDecimal: { toString: null } }],
    [{ $regularExpression: { pattern: 'a', options: { toString: null } } }],
    [{ $binary: { base64: '*', subType: '00' } }],
    [{ $uuid: 'x' }],
    [{ $timestamp: { t: -1, i: 0 } }],
    [{ $code: 5 }],
    [{ status: 'active' }],
  ])('%j names no value for certain', (document) => {
    expect(rightExtendedJson(document)).toBeUndefined();
  });
});

describe('exampleExtendedJson', () => {
  it.each([...KEY_MEANINGS.keys()])('shows the form of %s', (key) => {
    const example = exampleExtendedJson({ [key]: null });
    expect(example).toBeDefined();
    expect(checkExtendedJson(example).ok).toBe(true);
  });
});

describe('typescriptText', () => {
  it('prints a stored value as the code that builds it', () => {
    expect(
      typescriptText({
        a: { $oid: '64b000000000000000000001' },
        b: [{ $date: '2020-01-01T00:00:00Z' }, { $numberLong: '5' }, 1],
      }),
    ).toBe(
      '{"a":new ObjectId("64b000000000000000000001"),"b":[new Date("2020-01-01T00:00:00.000Z"),Long.fromString("5"),1]}',
    );
  });
});
