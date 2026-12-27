import { describe, expect, it } from 'vitest';
import { checkExtendedJson } from '../src/extended-json-form';
import { withExtendedJsonKeysInOrder } from '../src/extended-json-key-order';

describe('withExtendedJsonKeysInOrder', () => {
  it.each([
    [{ $timestamp: { i: 2, t: 1 } }, { $timestamp: { t: 1, i: 2 } }],
    [
      { $regularExpression: { options: 'i', pattern: 'a' } },
      { $regularExpression: { pattern: 'a', options: 'i' } },
    ],
    [
      { $binary: { subType: '00', base64: 'AQI=' } },
      { $binary: { base64: 'AQI=', subType: '00' } },
    ],
    [
      { a: [{ $code: 'f()', $scope: { b: { $timestamp: { i: 2, t: 1 } } } }] },
      { a: [{ $code: 'f()', $scope: { b: { $timestamp: { t: 1, i: 2 } } } }] },
    ],
  ])('puts the keys of a value in %j in order', (json, ordered) => {
    const written = withExtendedJsonKeysInOrder(json);
    expect(JSON.stringify(written)).toBe(JSON.stringify(ordered));
    expect(checkExtendedJson(written).ok).toBe(true);
  });

  it.each([
    [{ b: 1, a: { i: 2, t: 1 } }],
    [{ $timestamp: { i: 2, t: 1, x: 3 } }],
    [{ $timestamp: 5 }],
  ])('leaves %j as it is', (json) => {
    expect(JSON.stringify(withExtendedJsonKeysInOrder(json))).toBe(JSON.stringify(json));
  });
});
