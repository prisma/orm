import { readFileSync } from 'node:fs';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { StorageView } from '@internal/sql-contract/types';
import pack from '@internal/target-mariadb/pack';
import { MysqlContractSerializer } from '@internal/target-mysql/runtime';
import { describe, expect, it } from 'vitest';
import { contractWithView } from '../../../1-mysql/9-facade/test/stored-view-contract';

const serializer = new MysqlContractSerializer();

describe('a view on MariaDB', () => {
  it('is stored as the saved contract behind the SQL hash tests has it, with the enum members filled in and no other parameter', () => {
    const contract = contractWithView(pack);
    const saved = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../2-sql-family/1-core/contract/test/fixtures/hash-rules/mysql-view.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const printed = serializer.serializeContract(contract);
    expect(printed['formatVersion']).toBe(2);
    expect(contract.storage.storageHash).toBe(saved.storage.storageHash);
    expect(normalizeSqlStorage(printed['storage'])).toEqual(saved.storage);
  });

  it('is refused when a varchar column states no length', () => {
    expect(() => contractWithView(pack, {})).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.TYPE_PARAMS_INVALID',
        message: expect.stringContaining('Field "Totals.name"'),
      }),
    );
  });

  it('is read back from its file as the contract that was built', () => {
    const contract = contractWithView(pack);
    const read = serializer.deserializeContract(serializer.serializeContract(contract));

    expect(read.storage.namespaces['unbound']?.entries.view?.['customer_totals']).toBeInstanceOf(
      StorageView,
    );
    expect(serializer.serializeContract(read)).toEqual(serializer.serializeContract(contract));
  });
});
