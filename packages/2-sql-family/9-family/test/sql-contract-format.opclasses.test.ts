import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer } from './test-sql-contract-serializer';

const serializer = new TestSqlContractSerializer();

function written(index: object) {
  const contract = serializer.deserializeContract({
    formatVersion: 2,
    ...createSqlContract({
      storage: {
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: {
            id: UNBOUND_NAMESPACE_ID,
            entries: {
              table: {
                doc: {
                  columns: {
                    tags: { dataType: 'pg/jsonb', codecId: 'pg/jsonb@1', nullable: false },
                  },
                  uniques: [],
                  indexes: [{ name: 'doc_tags', unique: false, columns: ['tags'], ...index }],
                  foreignKeys: [],
                },
              },
            },
          },
        },
      },
    }),
  });
  return JSON.parse(JSON.stringify(serializer.serializeContract(contract)));
}

describe('the format version a contract with operator classes is written in', () => {
  it('is 2, and the file is read back', () => {
    const file = written({ opclasses: { tags: 'jsonb_path_ops' } });
    expect(file).toMatchObject({ formatVersion: 2 });
    expect(JSON.stringify(file)).toContain('"opclasses":{"tags":"jsonb_path_ops"}');
    expect(() => serializer.deserializeContract(file)).not.toThrow();
  });

  it('is 1 without one', () => {
    expect(written({})).toMatchObject({ formatVersion: 1 });
  });
});
