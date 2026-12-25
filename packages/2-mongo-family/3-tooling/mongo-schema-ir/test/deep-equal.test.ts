import { describe, expect, it } from 'vitest';
import { deepEqual } from '../src/index-equivalence';

describe('deepEqual', () => {
  it.each([
    ['empty', {}, []],
    ['with the same entries', { 0: 'x' }, ['x']],
    ['nested', { $ne: {} }, { $ne: [] }],
  ])('tells a document from an array, %s', (_name, document, array) => {
    expect(deepEqual(document, array)).toBe(false);
    expect(deepEqual(array, document)).toBe(false);
  });

  it('compares the order of keys', () => {
    expect(deepEqual({ a: 1, b: [2] }, { a: 1, b: [2] })).toBe(true);
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
  });
});
