import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer } from './test-sql-contract-serializer';

const serializer = new TestSqlContractSerializer();

function written(index: object) {
  const file = {
    formatVersion: 2,
    ...createSqlContract({
      tables: {
        [UNBOUND_NAMESPACE_ID]: {
          doc: {
            columns: { tags: { dataType: 'pg/jsonb', codecId: 'pg/jsonb@1', nullable: false } },
            uniques: [],
            indexes: [{ name: 'doc_tags', unique: false, columns: ['tags'], ...index }],
            foreignKeys: [],
          },
        },
      },
    }),
  };
  const contract = serializer.deserializeContract(JSON.parse(JSON.stringify(file)));
  return JSON.parse(JSON.stringify(serializer.serializeContract(contract)));
}

describe('the format version a contract with operator classes is written in', () => {
  it('is 2, and the file is read back', () => {
    const file = written({ opclasses: { tags: 'jsonb_path_ops' } });
    expect(file).toMatchObject({ formatVersion: 2 });
    expect(JSON.stringify(file)).toContain('"opclasses":{"tags":"jsonb_path_ops"}');
    expect(() => serializer.deserializeContract(file)).not.toThrow();
  });

  it.each([
    ['plain columns', {}],
    ['a sorted column', { columns: [{ name: 'tags', direction: 'desc', nulls: 'last' }] }],
    [
      'an expression that names a class',
      { columns: undefined, expression: '"tags" jsonb_path_ops', type: 'gin' },
    ],
  ])('is 1 for an index with %s, and the file is read back', (_, index) => {
    const file = written(index);
    expect(file).toMatchObject({ formatVersion: 1 });
    expect(() => serializer.deserializeContract(file)).not.toThrow();
  });
});
