import { defineIndexTypes } from '@internal/sql-contract/index-types';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import type { ModelNode } from '../src/contract-definition';
import { build, columnIndex, definitionOf, field, targetPack } from './table-node-helpers';

const targetWithIndexTypes = {
  ...targetPack,
  indexTypes: defineIndexTypes()
    .add('btree', { options: type('object'), ordered: true })
    .add('gin', { options: type('object') }),
};

function buildWithIndex(columns: readonly IndexColumn[], indexType: string) {
  const post: ModelNode = {
    modelName: 'Post',
    tableName: 'post',
    fields: [field('id'), field('createdAt')],
    id: { columns: ['id'] },
    indexes: [{ ...columnIndex(columns), type: indexType, map: 'post_created_idx' }],
  };
  return build({ ...definitionOf([post]), target: targetWithIndexTypes });
}

describe('an index with ordered columns and a registered type', () => {
  it('builds on an ordered type', () => {
    const contract = buildWithIndex([{ name: 'createdAt', direction: 'desc' }], 'btree');
    expect(
      contract.storage.namespaces['public']?.entries.table?.['post']?.indexes.map(
        (index) => index.columns,
      ),
    ).toEqual([[{ name: 'createdAt', direction: 'desc' }]]);
  });

  it('is refused on a type without column order', () => {
    expect(() =>
      buildWithIndex([{ name: 'createdAt', direction: 'desc', nulls: 'last' }], 'gin'),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          'Index "post_created_idx" of type "gin" orders the column "createdAt", but an index of this type has no column order.',
        meta: { indexType: 'gin', index: 'post_created_idx', column: 'createdAt' },
      }),
    );
  });
});
