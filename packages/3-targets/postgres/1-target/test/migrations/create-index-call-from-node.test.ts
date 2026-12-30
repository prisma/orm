import { SqlIndexIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { createIndexCallFromNode } from '../../src/core/migrations/issue-planner';

describe('createIndexCallFromNode', () => {
  it('passes the ordered columns of the node through', () => {
    const node = new SqlIndexIR({
      naming: { kind: 'exact', name: 'item_price_idx' },
      columns: ['tenant', { name: 'price', direction: 'desc', nulls: 'last' }],
      where: undefined,
      unique: false,
      type: undefined,
      options: undefined,
      annotations: undefined,
      dependsOn: undefined,
      partial: false,
    });
    expect(createIndexCallFromNode(node, 'public', 'item').columns).toEqual([
      'tenant',
      { name: 'price', direction: 'desc', nulls: 'last' },
    ]);
  });
});
