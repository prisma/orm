import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model, postgres15, sort } from '../../src/exports/contract-builder';

describe('sort from the Postgres contract builder', () => {
  it('orders index columns, nulls placement included, on a contract built from a version list', () => {
    const Post = model('Post', {
      fields: {
        id: field.column({ codecId: 'pg/int4@1' } as const).id(),
        userId: field.column({ codecId: 'pg/int4@1' } as const),
        title: field.column({ codecId: 'pg/text@1' } as const).optional(),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'post',
      indexes: [
        constraints.index([cols.userId, sort(cols.title, { direction: 'desc', nulls: 'last' })], {
          map: 'post_user_title',
        }),
      ],
    }));
    const contract = defineContract({ requiredCapabilities: postgres15, models: { Post } });
    const storage: SqlStorage = contract.storage;
    expect(storage.namespaces['public']?.entries.table?.['post']?.indexes).toEqual([
      {
        name: 'post_user_title',
        columns: ['userId', { name: 'title', direction: 'desc', nulls: 'last' }],
        unique: false,
      },
    ]);
  });
});
