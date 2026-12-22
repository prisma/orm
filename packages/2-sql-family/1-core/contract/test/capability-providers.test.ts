import { describe, expect, expectTypeOf, it } from 'vitest';
import { capabilityKeysProvidedBy, type HasCapabilities } from '../src/capability-providers';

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

describe('HasCapabilities', () => {
  type Required = readonly ('db.lateral' | 'db.returning')[];

  it('is true when the list holds every required key', () => {
    expectTypeOf<HasCapabilities<Required, 'db.returning'>>().toEqualTypeOf<true>();
    expectTypeOf<HasCapabilities<Required, 'db.lateral' | 'db.returning'>>().toEqualTypeOf<true>();
  });

  it('is false when the list lacks a required key', () => {
    expectTypeOf<HasCapabilities<Required, 'db.forUpdate'>>().toEqualTypeOf<false>();
    expectTypeOf<
      HasCapabilities<Required, 'db.returning' | 'db.forUpdate'>
    >().toEqualTypeOf<false>();
    expectTypeOf<HasCapabilities<readonly never[], 'db.returning'>>().toEqualTypeOf<false>();
  });

  it('reads a hand-written tuple of keys as the list of those keys', () => {
    type Tuple = readonly ['db.lateral', 'db.returning'];
    expectTypeOf<HasCapabilities<Tuple, 'db.returning'>>().toEqualTypeOf<true>();
    expectTypeOf<HasCapabilities<Tuple, 'db.forUpdate'>>().toEqualTypeOf<false>();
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
