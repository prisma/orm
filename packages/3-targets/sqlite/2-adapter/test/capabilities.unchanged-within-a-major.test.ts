import { describe, expect, it } from 'vitest';
import { sqliteAdapterCapabilities } from '../src/core/capabilities';

// Written out by hand, not read from the adapter, so that a change to the list fails here: emit writes this list into every SQLite contract, so changing it would change the profile hash of every such contract without its author changing anything.
const capabilitiesAsShipped = [
  'conn.interactiveTransactions',
  'db.foreignKeys',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.limit',
  'db.orderBy',
  'db.outerReferencesInDerivedTables',
  'db.returning',
];

describe('the capabilities the SQLite adapter declares', () => {
  it('do not change within a major version', () => {
    expect(sqliteAdapterCapabilities).toEqual(capabilitiesAsShipped);
  });
});
