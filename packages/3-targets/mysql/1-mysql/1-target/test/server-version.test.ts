import { describe, expect, expectTypeOf, it } from 'vitest';
import { mysqlCapabilitiesByVersion } from '../src/exports/server-version';
import {
  MYSQL_MIN_SERVER_VERSION,
  MYSQL_NEWEST_VERSION,
  type MysqlVersion,
} from '../src/exports/server-version-range';

// Written out by hand, not read from the table, so that a change to the table fails here.
const capabilitiesAsShipped = {
  '8.4': [
    'db.defaultInInsert',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.outerReferencesInDerivedTables',
    'db.rightJoin',
  ],
};

describe('the capabilities by MySQL version', () => {
  it('lists version 8.4', () => {
    expect(Object.keys(mysqlCapabilitiesByVersion)).toEqual(['8.4']);
  });

  it('names the oldest and newest versions, typed as literals, as the first and last rows of the table', () => {
    const versions = Object.keys(mysqlCapabilitiesByVersion);
    expect({ oldest: MYSQL_MIN_SERVER_VERSION, newest: MYSQL_NEWEST_VERSION }).toEqual({
      oldest: versions[0],
      newest: versions.at(-1),
    });
    expectTypeOf<MysqlVersion>().toEqualTypeOf<'8.4'>();
  });
});

describe("a supported MySQL version's capability list does not change within a major version", () => {
  it('changing it changes the profile hash of every contract written for that version, so every signed database must be signed again: only a major version may do that; adding a new version is fine', () => {
    expect(mysqlCapabilitiesByVersion).toEqual(capabilitiesAsShipped);
  });

  it('cannot be changed by an author who spreads it', () => {
    expect(Object.values(mysqlCapabilitiesByVersion).every(Object.isFrozen)).toBe(true);
  });
});
