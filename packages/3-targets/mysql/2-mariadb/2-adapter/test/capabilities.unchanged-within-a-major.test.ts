import { describe, expect, it } from 'vitest';
import { mariadbAdapterCapabilities } from '../src/core/capabilities';

// Written out by hand, not read from the adapter, so that a change to the list fails here: emit writes this list into every MariaDB contract, so changing it would change the profile hash of every such contract without its author changing anything.
const capabilitiesAsShipped = [
  'conn.interactiveTransactions',
  'db.defaultInInsert',
  'db.enums',
  'db.foreignKeys',
  'db.jsonAgg',
  'db.limit',
  'db.orderBy',
];

describe('the capabilities the MariaDB adapter declares', () => {
  it('do not change within a major version', () => {
    expect(mariadbAdapterCapabilities).toEqual(capabilitiesAsShipped);
  });
});
