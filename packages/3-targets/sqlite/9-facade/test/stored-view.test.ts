import { readFileSync } from 'node:fs';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { SqliteContractSerializer } from '@internal/target-sqlite/runtime';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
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

  it('is refused by the target, when a contract is built and when one is read', () => {
    const refusal = expect.objectContaining({
      code: 'CONTRACT.ARGUMENT_INVALID',
      message: expect.stringContaining('The SQLite target does not support views yet'),
    });
    expect(() => contractWithView(sqliteCreateNamespace)).toThrow(refusal);
    const serializer = new SqliteContractSerializer();
    const file = serializer.serializeContract(contractWithView());
    expect(() => serializer.deserializeContract(file)).toThrow(refusal);
  });
});
