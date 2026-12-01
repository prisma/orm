import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  type CapabilityKey,
  capabilityKeysProvidedBy,
  type HasCapabilities,
  isCapabilityKey,
} from '../src/capability-providers';

describe('isCapabilityKey', () => {
  it('accepts db. or conn. followed by a flag', () => {
    expect(
      ['db.returning', 'conn.interactiveTransactions', 'db.search.fuzzy'].map(isCapabilityKey),
    ).toEqual([true, true, true]);
  });

  it('refuses another namespace, a missing flag, or a value that is not a string', () => {
    expect(
      ['sql.returning', 'db.', 'returning', '.returning', 42, null].map(isCapabilityKey),
    ).toEqual([false, false, false, false, false, false]);
  });
});

describe('capabilityKeysProvidedBy', () => {
  it('keeps the keys of one provider, in their order', () => {
    const keys = ['conn.interactiveTransactions', 'db.lateral', 'db.returning'];
    expect({
      db: capabilityKeysProvidedBy(keys, 'db'),
      conn: capabilityKeysProvidedBy(keys, 'conn'),
    }).toEqual({
      db: ['db.lateral', 'db.returning'],
      conn: ['conn.interactiveTransactions'],
    });
  });
});

describe('CapabilityKey', () => {
  it('is a provider and a flag joined by a dot', () => {
    expectTypeOf<'db.returning'>().toExtend<CapabilityKey>();
    expectTypeOf<'sql.returning'>().not.toExtend<CapabilityKey>();
    expectTypeOf<'returning'>().not.toExtend<CapabilityKey>();
  });
});

describe('HasCapabilities', () => {
  type Required = readonly ['db.lateral', 'db.returning'];

  it('is true when the list holds every required key', () => {
    expectTypeOf<HasCapabilities<Required, 'db.returning'>>().toEqualTypeOf<true>();
    expectTypeOf<HasCapabilities<Required, 'db.lateral' | 'db.returning'>>().toEqualTypeOf<true>();
  });

  it('is false when the list lacks a required key', () => {
    expectTypeOf<HasCapabilities<Required, 'db.forUpdate'>>().toEqualTypeOf<false>();
    expectTypeOf<
      HasCapabilities<Required, 'db.returning' | 'db.forUpdate'>
    >().toEqualTypeOf<false>();
    expectTypeOf<HasCapabilities<readonly [], 'db.returning'>>().toEqualTypeOf<false>();
  });

  it('reads the keys of a list typed both as strings and as its literal keys', () => {
    expectTypeOf<
      HasCapabilities<readonly string[] & Required, 'db.returning'>
    >().toEqualTypeOf<true>();
  });

  it('is false for a list whose keys the type does not know', () => {
    expectTypeOf<HasCapabilities<readonly string[], 'db.returning'>>().toEqualTypeOf<false>();
    expectTypeOf<HasCapabilities<unknown, 'db.returning'>>().toEqualTypeOf<false>();
  });
});
