import { describe, expect, it } from 'vitest';
import { sqliteAdapterDescriptorMeta } from '../src/core/descriptor-meta';

// Written out by hand, not read from the adapter, so that a change to the list fails here: emit writes this list into every SQLite contract, so changing it would change the profile hash of every such contract without its author changing anything.
const capabilitiesAsShipped = {
  db: {
    orderBy: true,
    limit: true,
    lateral: false,
    jsonAgg: true,
    outerReferencesInDerivedTables: true,
    jsonAggWithoutTruncation: true,
    returning: true,
    foreignKeys: true,
    enums: false,
    insertOnConflictSkip: true,
    insertOnConflictWithoutTarget: true,
    insertOnConflictTarget: true,
  },
  conn: { interactiveTransactions: true },
};

describe('the capabilities the SQLite adapter declares', () => {
  it('do not change within a major version', () => {
    expect(sqliteAdapterDescriptorMeta.capabilities).toEqual(capabilitiesAsShipped);
  });
});
