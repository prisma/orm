import { describe, expect, expectTypeOf, it } from 'vitest';
import { sqliteCapabilitiesByVersion } from '../src/exports/server-version';
import {
  SQLITE_MIN_VERSION,
  SQLITE_NEWEST_VERSION,
  type SqliteVersion,
} from '../src/exports/server-version-range';

// Written out by hand, not read from the table, so that a change to the table fails here.
const capabilitiesAsShipped = {
  '3.38': [
    'db.insertOnConflictSkip',
    'db.insertOnConflictTarget',
    'db.insertOnConflictWithoutTarget',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.outerReferencesInDerivedTables',
    'db.returning',
  ],
  '3.39': [
    'db.fullJoin',
    'db.insertOnConflictSkip',
    'db.insertOnConflictTarget',
    'db.insertOnConflictWithoutTarget',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.outerReferencesInDerivedTables',
    'db.returning',
    'db.rightJoin',
  ],
};

describe('the capabilities by SQLite version', () => {
  it('lists versions 3.38 and 3.39', () => {
    expect(Object.keys(sqliteCapabilitiesByVersion)).toEqual(['3.38', '3.39']);
  });

  it('names the oldest and newest versions, typed as literals, as the first and last rows of the table', () => {
    const versions = Object.keys(sqliteCapabilitiesByVersion);
    expect({ oldest: SQLITE_MIN_VERSION, newest: SQLITE_NEWEST_VERSION }).toEqual({
      oldest: versions[0],
      newest: versions.at(-1),
    });
    expectTypeOf<SqliteVersion>().toEqualTypeOf<'3.38' | '3.39'>();
  });
});

describe("a supported SQLite version's capability list does not change within a major version", () => {
  it('changing it changes the profile hash of every contract written for that version, so every signed database must be signed again: only a major version may do that; adding a new version is fine', () => {
    expect(sqliteCapabilitiesByVersion).toEqual(capabilitiesAsShipped);
  });

  it('cannot be changed by an author who spreads it', () => {
    expect(Object.values(sqliteCapabilitiesByVersion).every(Object.isFrozen)).toBe(true);
  });
});
