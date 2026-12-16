import { hasContractStore } from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import type { SqlContractStore, SqlControlAdapter } from '../src/core/control-adapter';
import { createSqlFamilyInstance } from '../src/core/control-instance';
import { makeStack } from './control-instance-stack.helpers';

const driver = {} as SqlControlDriverInstance<string>;

const entry = {
  edgeId: 'a->b',
  from: 'a',
  to: 'b',
  migrationName: '20260101T0000_init',
  migrationHash: 'sha256:init',
  operations: [],
};

function familyWith(options: { readonly storeFails?: boolean; readonly declaresStore: boolean }) {
  const events: unknown[] = [];
  const adapter = {
    familyId: 'sql',
    targetId: 'postgres',
    async writeLedgerEntry(_driver: unknown, space: string, written: unknown) {
      events.push({ ledger: space, written });
    },
  };
  const contractStore: SqlContractStore<'postgres'> = {
    async storeContract({ adapter: given, storageHash, contractJson }) {
      events.push({ store: storageHash, contractJson, onTheAdapter: given === adapter });
      if (options.storeFails === true) throw new Error('store failed');
    },
    async readContract({ storageHash }) {
      return storageHash === 'b' ? { stored: 'b' } : undefined;
    },
  };
  const instance = createSqlFamilyInstance(
    makeStack({
      createAdapter: () => adapter as unknown as SqlControlAdapter<string>,
      ...(options.declaresStore ? { contractStore } : {}),
    }),
  );
  return { instance, events };
}

describe('sql family contract store', () => {
  it('has readContract exactly when the adapter descriptor declares a contract store', async () => {
    const withStore = familyWith({ declaresStore: true }).instance;
    const withoutStore = familyWith({ declaresStore: false }).instance;

    expect({
      withStore: hasContractStore(withStore),
      withoutStore: hasContractStore(withoutStore),
      read: await withStore.readContract?.({ driver, storageHash: 'b' }),
      readNone: await withStore.readContract?.({ driver, storageHash: 'c' }),
    }).toEqual({
      withStore: true,
      withoutStore: false,
      read: { stored: 'b' },
      readNone: undefined,
    });
  });

  it('stores the destination contract before the ledger row, and hands the ledger write no contract', async () => {
    const { instance, events } = familyWith({ declaresStore: true });

    await instance.writeLedgerEntry({
      driver,
      space: 'app',
      entry: { ...entry, destinationContractJson: { v: 1 } },
    });

    expect(events).toEqual([
      { store: 'b', contractJson: { v: 1 }, onTheAdapter: true },
      { ledger: 'app', written: entry },
    ]);
  });

  it('writes no ledger row when storing the contract fails', async () => {
    const { instance, events } = familyWith({ declaresStore: true, storeFails: true });

    await expect(
      instance.writeLedgerEntry({
        driver,
        space: 'app',
        entry: { ...entry, destinationContractJson: { v: 1 } },
      }),
    ).rejects.toThrow('store failed');
    expect(events).toEqual([{ store: 'b', contractJson: { v: 1 }, onTheAdapter: true }]);
  });

  it('writes the ledger row and stores nothing for a migration handed no contract', async () => {
    const { instance, events } = familyWith({ declaresStore: true });

    await instance.writeLedgerEntry({
      driver,
      space: 'app',
      entry: { ...entry, destinationContractJson: undefined },
    });

    expect(events).toEqual([{ ledger: 'app', written: entry }]);
  });

  it('ignores a contract it is handed when the adapter keeps no contract store', async () => {
    const { instance, events } = familyWith({ declaresStore: false });

    await instance.writeLedgerEntry({
      driver,
      space: 'app',
      entry: { ...entry, destinationContractJson: { v: 1 } },
    });

    expect(events).toEqual([{ ledger: 'app', written: entry }]);
  });
});
