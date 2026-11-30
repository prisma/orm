import { describe, expect, it } from 'vitest';
import type { DatabaseConfigRecord } from '../src/control/database-config';
import {
  compareMarkerDatabasePolicies,
  DATA_PROTECTION_KEYS,
  DATABASE_POLICIES_KEYS,
  DATABASE_POLICIES_META_KEY,
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  databasePoliciesMovedFailure,
  databasePoliciesOf,
  databasePolicyDifferences,
  movedDatabasePoliciesWhy,
  PartialDatabasePoliciesSchema,
  parseDeclaredDatabasePolicies,
  storedDatabasePolicies,
  withDeclaredDatabasePolicies,
} from '../src/control/database-policies';

function recording(policies: unknown): DatabaseConfigRecord {
  return { policies };
}

const RECORDING_NONE: DatabaseConfigRecord = { policies: undefined };

const MIGRATE_ONLY: DatabasePolicies = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-forbidden',
  },
};

describe('databasePoliciesOf', () => {
  it('gives the defaults when the database records no policies', () => {
    expect(databasePoliciesOf(RECORDING_NONE).assertOk()).toEqual(DEFAULT_DATABASE_POLICIES);
  });

  it('reads the policies the database records', () => {
    expect(databasePoliciesOf(recording(MIGRATE_ONLY)).assertOk()).toEqual(MIGRATE_ONLY);
  });

  it('keeps the key a marker records the policies under', () => {
    expect(DATABASE_POLICIES_META_KEY).toBe('policies');
  });

  it('fills settings the database leaves out from the defaults, and sorts the strategies', () => {
    expect(
      databasePoliciesOf(
        recording({
          change: ['reconcile', 'migrate'],
          dataProtection: { dataLoss: 'data-loss-permitted' },
        }),
      ).assertOk(),
    ).toEqual({
      change: ['migrate', 'reconcile'],
      dataProtection: {
        dataLoss: 'data-loss-permitted',
        accessWidening: 'access-widening-with-consent',
      },
    });
  });

  it.each([
    ['a string', 'migrate-only'],
    ['an empty change policy', { change: [] }],
    ['an unknown strategy', { change: ['deploy'] }],
    ['an unknown data loss level', { dataProtection: { dataLoss: 'anything-goes' } }],
    ['an unknown key', { change: ['migrate'], mode: 'strict' }],
    ['JSON null', null],
  ])('returns why the policies cannot be read when the database records %s', (_, policies) => {
    expect(databasePoliciesOf(recording(policies)).assertNotOk()).toEqual({
      why: expect.stringContaining(
        'The policies the database records are not a valid policy declaration',
      ),
    });
  });

  it('names no marker field in why the policies cannot be read', () => {
    expect(databasePoliciesOf(recording('x')).assertNotOk().why).not.toContain('meta');
  });
});

describe('databasePolicyDifferences', () => {
  it('finds nothing when the declaration is empty', () => {
    expect(databasePolicyDifferences({}, MIGRATE_ONLY)).toEqual([]);
  });

  it('compares change strategies as a set', () => {
    expect(
      databasePolicyDifferences({ change: ['reconcile', 'migrate'] }, DEFAULT_DATABASE_POLICIES),
    ).toEqual([]);
  });

  it('names each differing setting by its key path in the ref, in a fixed order', () => {
    expect(
      databasePolicyDifferences(
        {
          dataProtection: {
            accessWidening: 'access-widening-forbidden',
            dataLoss: 'data-loss-forbidden',
          },
          change: ['migrate'],
        },
        DEFAULT_DATABASE_POLICIES,
      ),
    ).toEqual([
      { setting: 'change', declared: ['migrate'], inForce: ['migrate', 'reconcile'] },
      {
        setting: 'dataProtection.dataLoss',
        declared: 'data-loss-forbidden',
        inForce: 'data-loss-with-consent',
      },
      {
        setting: 'dataProtection.accessWidening',
        declared: 'access-widening-forbidden',
        inForce: 'access-widening-with-consent',
      },
    ]);
  });
});

describe('withDeclaredDatabasePolicies', () => {
  it('lays the declared settings over those in force', () => {
    expect(
      withDeclaredDatabasePolicies(DEFAULT_DATABASE_POLICIES, {
        change: ['migrate'],
        dataProtection: { accessWidening: 'access-widening-forbidden' },
      }),
    ).toEqual({
      change: ['migrate'],
      dataProtection: {
        dataLoss: 'data-loss-with-consent',
        accessWidening: 'access-widening-forbidden',
      },
    });
  });
});

describe('the policy key lists', () => {
  it('name every key a declaration may carry, and the parser rejects any other', () => {
    const full = {
      change: ['migrate'],
      dataProtection: Object.fromEntries(
        DATA_PROTECTION_KEYS.map((key) => [key, DEFAULT_DATABASE_POLICIES.dataProtection[key]]),
      ),
    };
    expect({
      keys: Object.keys(full),
      full: PartialDatabasePoliciesSchema.allows(full),
      extra: PartialDatabasePoliciesSchema.allows({ ...full, extra: 1 }),
      extraDataProtection: PartialDatabasePoliciesSchema.allows({
        dataProtection: { ...full.dataProtection, extra: 1 },
      }),
    }).toEqual({
      keys: [...DATABASE_POLICIES_KEYS],
      full: true,
      extra: false,
      extraDataProtection: false,
    });
  });
});

describe('a policy declaration that is a list', () => {
  it.each([
    ['the policies', []],
    ['data protection', { dataProtection: [] }],
  ])('is rejected when %s are a list', (_name, value) => {
    expect(PartialDatabasePoliciesSchema.allows(value)).toBe(false);
  });

  it('makes a database that records one unreadable, not the default policies', () => {
    expect(databasePoliciesOf(recording([]))).toMatchObject({ ok: false });
  });
});

describe('parseDeclaredDatabasePolicies', () => {
  it('returns the declaration it reads', () => {
    expect(parseDeclaredDatabasePolicies({ change: ['migrate'] })).toMatchObject({
      ok: true,
      value: { change: ['migrate'] },
    });
  });

  it('names the path and the problem of each invalid field', () => {
    const parsed = parseDeclaredDatabasePolicies({ change: ['migrat'], extra: 1 });

    expect(parsed.ok ? undefined : parsed.failure).toEqual([
      { path: 'change[0]', problem: 'must be "migrate" or "reconcile" (was "migrat")' },
      { path: 'extra', problem: 'must be removed' },
    ]);
  });

  it('gives an empty path when the whole declaration is invalid', () => {
    const parsed = parseDeclaredDatabasePolicies([]);

    expect(parsed.ok ? undefined : parsed.failure).toEqual([
      { path: '', problem: 'must be an object, not a list (was [])' },
    ]);
  });
});

describe('compareMarkerDatabasePolicies', () => {
  it('holds the defaults when the database records nothing', () => {
    expect(compareMarkerDatabasePolicies(RECORDING_NONE, DEFAULT_DATABASE_POLICIES)).toEqual({
      kind: 'held',
    });
  });

  it('reports the policies another run recorded as moved, with the policies found', () => {
    expect(
      compareMarkerDatabasePolicies(recording(MIGRATE_ONLY), DEFAULT_DATABASE_POLICIES),
    ).toEqual({ kind: 'moved', found: MIGRATE_ONLY });
  });

  it('reports policies that cannot be read as unreadable, not moved', () => {
    expect(compareMarkerDatabasePolicies(recording('x'), DEFAULT_DATABASE_POLICIES)).toMatchObject({
      kind: 'unreadable',
      why: expect.stringContaining('not a valid policy declaration'),
    });
  });
});

describe('databasePoliciesMovedFailure', () => {
  it('names each moved setting and carries the policies, not the hashes', () => {
    const found: DatabasePolicies = { ...DEFAULT_DATABASE_POLICIES, change: ['reconcile'] };

    const failure = databasePoliciesMovedFailure(DEFAULT_DATABASE_POLICIES, found);

    expect({ code: failure.code, why: failure.why, meta: failure.meta }).toEqual({
      code: 'MIGRATION.MARKER_CAS_FAILURE',
      why: "The database's policies changed after this run checked them: change moved from migrate, reconcile to reconcile. Run the command again to check them anew.",
      meta: {
        reason: 'databasePolicies',
        space: 'app',
        checkedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
        foundDatabasePolicies: found,
      },
    });
  });
});

describe('movedDatabasePoliciesWhy', () => {
  it('names every setting that moved, from the value checked to the value found', () => {
    expect(movedDatabasePoliciesWhy('db sign', DEFAULT_DATABASE_POLICIES, MIGRATE_ONLY)).toBe(
      "The database's policies changed after db sign checked them: change moved from migrate, reconcile to migrate; dataProtection.dataLoss moved from data-loss-with-consent to data-loss-forbidden; dataProtection.accessWidening moved from access-widening-with-consent to access-widening-forbidden.",
    );
  });
});

describe('storedDatabasePolicies', () => {
  it('stores plain JSON that reads back as the same policies', () => {
    const stored = storedDatabasePolicies({ ...MIGRATE_ONLY, change: ['reconcile', 'migrate'] });
    expect(JSON.parse(JSON.stringify(stored))).toEqual({
      change: ['migrate', 'reconcile'],
      dataProtection: MIGRATE_ONLY.dataProtection,
    });
    expect(PartialDatabasePoliciesSchema.allows(stored)).toBe(true);
  });
});
