import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { validateSqlContractFully } from '../src/validators';

function contractFile(formatVersion: number, index: object) {
  const contract = createSqlContract({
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
  });
  return { formatVersion, ...contract };
}

const opclasses = { tags: 'jsonb_path_ops' };

describe('operator classes and the format version', () => {
  it('are refused in a version 1 file, naming the index', () => {
    expect(() => validateSqlContractFully(contractFile(1, { opclasses }))).toThrow(
      'is in format version 1 but has content that needs format version 2: the operator classes of index "doc_tags" on table "doc".',
    );
  });

  it('are read from a version 2 file', () => {
    expect(() => validateSqlContractFully(contractFile(2, { opclasses }))).not.toThrow();
  });

  it.each([
    ['plain columns', {}],
    ['a sorted column', { columns: [{ name: 'tags', direction: 'desc', nulls: 'last' }] }],
    [
      'an expression that names a class',
      { columns: undefined, expression: '"tags" jsonb_path_ops', type: 'gin' },
    ],
  ])('are not found in a version 1 file whose index has %s', (_, index) => {
    const file = JSON.parse(JSON.stringify(contractFile(1, index)));
    expect(() => validateSqlContractFully(file)).not.toThrow();
  });
});
