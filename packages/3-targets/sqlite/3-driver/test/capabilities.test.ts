import { describe, expect, it } from 'vitest';
import { sqliteDriverCapabilities } from '../src/exports/capabilities';
import controlDriver from '../src/exports/control';
import runtimeDriver from '../src/exports/runtime';

// Written out by hand, not read from the driver, so that a change to the list fails here: a contract that spreads it requires it, so changing it would change the profile hash of every such contract.
const capabilitiesAsShipped = ['conn.interactiveTransactions'];

describe('the SQLite driver capabilities', () => {
  it('declare, on the runtime driver and its instance, what the connection provides: interactive transactions', () => {
    expect({
      list: sqliteDriverCapabilities,
      descriptor: runtimeDriver.capabilities,
      instance: runtimeDriver.create().capabilities,
    }).toEqual({
      list: capabilitiesAsShipped,
      descriptor: capabilitiesAsShipped,
      instance: capabilitiesAsShipped,
    });
  });

  it('declare nothing on the control driver, which migrates and does not run the application', () => {
    expect(Object.hasOwn(controlDriver, 'capabilities')).toBe(false);
  });

  it('cannot be changed by an author who spreads them', () => {
    expect(Object.isFrozen(sqliteDriverCapabilities)).toBe(true);
  });
});
