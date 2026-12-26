import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { isDateValue, isMapValue, isRecord, isSetValue } from '../src/guards';

describe('isRecord', () => {
  it('accepts plain objects', () => {
    expect([isRecord({}), isRecord({ a: 1 }), isRecord(Object.create(null))]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('rejects null, arrays, primitives and functions', () => {
    expect(
      [null, undefined, [], [1], 0, 'text', true, () => undefined].map((value) => isRecord(value)),
    ).toEqual([false, false, false, false, false, false, false, false]);
  });
});

describe('isDateValue', () => {
  it('accepts a Date and rejects other values', () => {
    expect([new Date(0), {}, '2024-01-01', null].map(isDateValue)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('accepts a Date created in another realm', () => {
    expect(isDateValue(runInNewContext('new Date(0)'))).toBe(true);
  });

  it('accepts a Date that carries a custom toStringTag', () => {
    const tagged = new Date(0);
    Object.defineProperty(tagged, Symbol.toStringTag, { value: 'Custom' });
    expect(isDateValue(tagged)).toBe(true);
  });

  it('rejects an object that only claims the Date tag', () => {
    expect(isDateValue({ [Symbol.toStringTag]: 'Date' })).toBe(false);
  });

  it('accepts a Date whose prototype was changed', () => {
    const date = runInNewContext('new Date(0)');
    Object.setPrototypeOf(date, null);
    expect(isDateValue(date)).toBe(true);
  });
});

describe('isMapValue', () => {
  it('accepts a Map, including one created in another realm', () => {
    expect([
      isMapValue(new Map()),
      isMapValue(runInNewContext('new Map()')),
      isMapValue({}),
    ]).toEqual([true, true, false]);
  });
});

describe('isSetValue', () => {
  it('accepts a Set whose prototype was changed', () => {
    const set = new Set();
    Object.setPrototypeOf(set, null);
    expect(isSetValue(set)).toBe(true);
  });

  it('accepts a Set, including one created in another realm', () => {
    expect([
      isSetValue(new Set()),
      isSetValue(runInNewContext('new Set()')),
      isSetValue([]),
    ]).toEqual([true, true, false]);
  });
});
