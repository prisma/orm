import { describe, expect, it } from 'vitest';
import { postgresCapabilitiesByVersion } from '../src/exports/server-version';

// Written out by hand, not read from the table, so that a change to the table fails here.
const capabilitiesAsShipped = {
  15: [
    'db.checkConstraint',
    'db.defaultInInsert',
    'db.distinctOn',
    'db.forKeyShare',
    'db.forNoKeyUpdate',
    'db.forShare',
    'db.forUpdate',
    'db.fullJoin',
    'db.insertOnConflictSkip',
    'db.insertOnConflictTarget',
    'db.insertOnConflictWithoutTarget',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.lateral',
    'db.lockNowait',
    'db.lockOf',
    'db.lockSkipLocked',
    'db.outerReferencesInDerivedTables',
    'db.returning',
    'db.scalarList',
  ],
  16: [
    'db.checkConstraint',
    'db.defaultInInsert',
    'db.distinctOn',
    'db.forKeyShare',
    'db.forNoKeyUpdate',
    'db.forShare',
    'db.forUpdate',
    'db.fullJoin',
    'db.insertOnConflictSkip',
    'db.insertOnConflictTarget',
    'db.insertOnConflictWithoutTarget',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.lateral',
    'db.lockNowait',
    'db.lockOf',
    'db.lockSkipLocked',
    'db.outerReferencesInDerivedTables',
    'db.returning',
    'db.scalarList',
  ],
  17: [
    'db.checkConstraint',
    'db.defaultInInsert',
    'db.distinctOn',
    'db.forKeyShare',
    'db.forNoKeyUpdate',
    'db.forShare',
    'db.forUpdate',
    'db.fullJoin',
    'db.insertOnConflictSkip',
    'db.insertOnConflictTarget',
    'db.insertOnConflictWithoutTarget',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.lateral',
    'db.lockNowait',
    'db.lockOf',
    'db.lockSkipLocked',
    'db.outerReferencesInDerivedTables',
    'db.returning',
    'db.scalarList',
  ],
  18: [
    'db.checkConstraint',
    'db.defaultInInsert',
    'db.distinctOn',
    'db.forKeyShare',
    'db.forNoKeyUpdate',
    'db.forShare',
    'db.forUpdate',
    'db.fullJoin',
    'db.insertOnConflictSkip',
    'db.insertOnConflictTarget',
    'db.insertOnConflictWithoutTarget',
    'db.jsonAgg',
    'db.jsonAggWithoutTruncation',
    'db.lateral',
    'db.lockNowait',
    'db.lockOf',
    'db.lockSkipLocked',
    'db.outerReferencesInDerivedTables',
    'db.returning',
    'db.scalarList',
  ],
};

describe("a supported PostgreSQL version's capability list does not change within a major version", () => {
  it('changing it changes the profile hash of every contract written for that version, so every signed database must be signed again: only a major version may do that; adding a new version is fine', () => {
    const shipped = Object.fromEntries(
      Object.keys(capabilitiesAsShipped).map((version) => [
        version,
        postgresCapabilitiesByVersion[
          Number(version) as keyof typeof postgresCapabilitiesByVersion
        ],
      ]),
    );
    expect(shipped).toEqual(capabilitiesAsShipped);
  });
});
