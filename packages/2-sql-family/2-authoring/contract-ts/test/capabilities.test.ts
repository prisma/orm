import { describe, expect, expectTypeOf, it } from 'vitest';
import { type CapabilityKey, capabilitiesFromKeys, capabilityKeysOf } from '../src/capabilities';

describe('capabilitiesFromKeys', () => {
  it('stores each key as its namespace and flag, as a contract records them', () => {
    const capabilities = capabilitiesFromKeys(['db.returning', 'db.lateral', 'db.distinctOn']);

    expect(capabilities).toEqual({
      db: {
        returning: true,
        lateral: true,
        distinctOn: true,
      },
    });
    expectTypeOf(capabilities).toEqualTypeOf<{
      readonly db: {
        readonly returning: true;
        readonly lateral: true;
        readonly distinctOn: true;
      };
    }>();
  });

  it('keeps each key literally in the type when the list is spread from lists typed as arrays', () => {
    const database: readonly ('db.returning' | 'db.lateral')[] = ['db.returning', 'db.lateral'];
    const connection: readonly 'conn.interactiveTransactions'[] = ['conn.interactiveTransactions'];
    const capabilities = capabilitiesFromKeys([...database, ...connection]);

    expect(capabilities).toEqual({
      db: {
        returning: true,
        lateral: true,
      },
      conn: {
        interactiveTransactions: true,
      },
    });
    expectTypeOf(capabilities).toEqualTypeOf<{
      readonly db: {
        readonly returning: true;
        readonly lateral: true;
      };
      readonly conn: {
        readonly interactiveTransactions: true;
      };
    }>();
  });

  it('splits a key at its first dot, so the flag may contain dots', () => {
    expect(capabilitiesFromKeys(['db.search.fuzzy'])).toEqual({ db: { 'search.fuzzy': true } });
  });
});

describe('capabilityKeysOf', () => {
  it('lists the flags that are on as keys, and leaves out the ones that are off', () => {
    const keys = capabilityKeysOf({
      db: {
        returning: true,
        lateral: false,
        distinctOn: true,
      },
    } as const);

    expect(keys).toEqual(['db.returning', 'db.distinctOn']);
    expectTypeOf(keys).toEqualTypeOf<readonly ('db.returning' | 'db.distinctOn')[]>();
    expect(Object.isFrozen(keys)).toBe(true);
  });

  it('gives back the capabilities it was given, through capabilitiesFromKeys', () => {
    const matrix = { db: { returning: true, distinctOn: true } } as const;
    expect(capabilitiesFromKeys(capabilityKeysOf(matrix))).toEqual(matrix);
  });

  it('lists nothing for a set with no flags', () => {
    const keys = capabilityKeysOf({} as const);
    expect(keys).toEqual([]);
    expectTypeOf(keys).toEqualTypeOf<readonly never[]>();
  });
});

describe('CapabilityKey', () => {
  it('is a namespace and a flag joined by a dot', () => {
    expectTypeOf<'db.returning'>().toExtend<CapabilityKey>();
    expectTypeOf<'returning'>().not.toExtend<CapabilityKey>();
  });
});
