import { describe, expect, it } from 'vitest';
import { capabilityKeysDeclaredBy } from '../src/shared/capabilities';

describe('capabilityKeysDeclaredBy', () => {
  it('gives the list a component declares, and none for a component that declares none', () => {
    expect({
      declared: capabilityKeysDeclaredBy({
        id: 'driver',
        capabilities: ['conn.interactiveTransactions'],
      }),
      none: capabilityKeysDeclaredBy({ id: 'adapter' }),
    }).toEqual({ declared: ['conn.interactiveTransactions'], none: [] });
  });

  it.each([
    [
      'grouped by provider, as development builds declared them',
      { conn: { interactiveTransactions: true } },
    ],
    ['a list holding something other than a key', ['db.returning', 42]],
  ])('refuses capabilities %s, naming the component', (_, capabilities) => {
    expect(() =>
      capabilityKeysDeclaredBy({
        id: 'outside-driver',
        capabilities: capabilities as unknown as readonly string[],
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: `The component "outside-driver" declares capabilities that are not a list of capability keys, such as ['db.returning']. Capabilities are declared as a list of keys from this release on; update the component.`,
        meta: { packId: 'outside-driver', reason: 'capabilities-not-a-list' },
      }),
    );
  });

  it('names a component that has no id by its name, and gives no pack id', () => {
    expect(() =>
      capabilityKeysDeclaredBy({
        name: 'sql postgres driver',
        capabilities: { db: { returning: true } } as unknown as readonly string[],
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: expect.stringContaining(
          'The component "sql postgres driver" declares capabilities',
        ),
        meta: { reason: 'capabilities-not-a-list' },
      }),
    );
  });
});
