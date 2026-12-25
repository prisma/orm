import { readFileSync } from 'node:fs';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { StorageView } from '@internal/sql-contract/types';
import { SqliteContractSerializer } from '@internal/target-sqlite/runtime';
import { describe, expect, it } from 'vitest';
import { contractWithView } from './stored-view-contract';

describe('a view on SQLite', () => {
  it('is stored as the saved contract behind the SQL hash tests has it', () => {
    const contract = contractWithView();
    const saved = JSON.parse(
      readFileSync(
        new URL(
          '../../../../2-sql-family/1-core/contract/test/fixtures/hash-rules/sqlite-view.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const printed = new SqliteContractSerializer().serializeContract(contract);
    expect(printed['formatVersion']).toBe(2);
    expect(contract.storage.storageHash).toBe(saved.storage.storageHash);
    expect(normalizeSqlStorage(printed['storage'])).toEqual(saved.storage);
  });

  it('is read back from its file as the contract that was built', () => {
    const serializer = new SqliteContractSerializer();
    const contract = contractWithView();
    const read = serializer.deserializeContract(serializer.serializeContract(contract));

    expect(read.storage.namespaces['unbound']?.entries.view?.['customer_totals']).toBeInstanceOf(
      StorageView,
    );
    expect(serializer.serializeContract(read)).toEqual(serializer.serializeContract(contract));
  });
});
