import { describe, expect, it } from 'vitest';
import { mariadbAdapterDescriptorMeta } from '../src/core/descriptor-meta';

// Written out by hand, not read from the adapter, so that a change to the list fails here: emit writes this list into every MariaDB contract, so changing it would change the profile hash of every such contract without its author changing anything.
const capabilitiesAsShipped = {
  db: {
    orderBy: true,
    limit: true,
    foreignKeys: true,
    enums: true,
    defaultInInsert: true,
    jsonAgg: true,
    outerReferencesInDerivedTables: false,
    jsonAggWithoutTruncation: false,
    returning: false,
  },
  conn: { interactiveTransactions: true },
};

describe('the capabilities the MariaDB adapter declares', () => {
  it('do not change within a major version', () => {
    expect(mariadbAdapterDescriptorMeta.capabilities).toEqual(capabilitiesAsShipped);
  });
});
