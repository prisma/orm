import { describe, expect, expectTypeOf, it } from 'vitest';
import { mariadbCapabilitiesByVersion } from '../src/exports/server-version';
import {
  MARIADB_MIN_SERVER_VERSION,
  MARIADB_NEWEST_VERSION,
  type MariadbVersion,
} from '../src/exports/server-version-range';

// Written out by hand, not read from the table, so that a change to the table fails here.
const capabilitiesAsShipped = {
  '10.11': ['db.defaultInInsert', 'db.jsonAgg', 'db.rightJoin'],
};

describe('the capabilities by MariaDB version', () => {
  it('lists version 10.11', () => {
    expect(Object.keys(mariadbCapabilitiesByVersion)).toEqual(['10.11']);
  });

  it('names the oldest and newest versions, typed as literals, as the first and last rows of the table', () => {
    const versions = Object.keys(mariadbCapabilitiesByVersion);
    expect({ oldest: MARIADB_MIN_SERVER_VERSION, newest: MARIADB_NEWEST_VERSION }).toEqual({
      oldest: versions[0],
      newest: versions.at(-1),
    });
    expectTypeOf<MariadbVersion>().toEqualTypeOf<'10.11'>();
  });
});

describe("a supported MariaDB version's capability list does not change within a major version", () => {
  it('changing it changes the profile hash of every contract written for that version, so every signed database must be signed again: only a major version may do that; adding a new version is fine', () => {
    expect(mariadbCapabilitiesByVersion).toEqual(capabilitiesAsShipped);
  });

  it('cannot be changed by an author who spreads it', () => {
    expect(Object.values(mariadbCapabilitiesByVersion).every(Object.isFrozen)).toBe(true);
  });
});
