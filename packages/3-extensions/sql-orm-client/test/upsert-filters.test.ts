import { describe, expect, it } from 'vitest';
import { createCollectionFor, withReturningCapability } from './collection-fixtures';

const needsTransaction = {
  code: 'ORM.OPERATION_UNSUPPORTED',
  meta: { method: 'upsert()', model: 'User', reason: 'no-transaction' },
};

describe('upsert() after where() or whereUnique() checks its row against the filter', () => {
  it('so on a queryable that cannot open a transaction it is refused, and nothing runs', async () => {
    const { collection, runtime } = createCollectionFor('User', withReturningCapability());

    await expect(
      collection.where({ name: 'Alice' }).upsert({
        create: { id: 1, name: 'Alice', email: 'a@b.com' },
        update: { name: 'Alice' },
        conflictOn: ['id'],
      }),
    ).rejects.toThrow(expect.objectContaining(needsTransaction));
    expect(runtime.executions).toEqual([]);
  });

  it('after whereUnique() too', async () => {
    const { collection } = createCollectionFor('User', withReturningCapability());

    await expect(
      collection.whereUnique({ id: 1 }).upsert({
        create: { id: 1, name: 'Alice', email: 'a@b.com' },
        update: {},
        conflictOn: ['id'],
      }),
    ).rejects.toThrow(expect.objectContaining(needsTransaction));
  });

  it('for a filter written as a callback too', async () => {
    const { collection } = createCollectionFor('User', withReturningCapability());

    await expect(
      collection
        .where((user) => user.email.eq('a@b.com'))
        .upsert({
          create: { id: 1, name: 'Alice', email: 'a@b.com' },
          update: {},
          conflictOn: ['id'],
        }),
    ).rejects.toThrow(expect.objectContaining(needsTransaction));
  });
});
