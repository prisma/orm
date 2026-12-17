import { describe, expect, it } from 'vitest';
import { createCollectionFor, withReturningCapability } from './collection-fixtures';

const refusal = {
  code: 'ORM.ARGUMENT_INVALID',
  message:
    'upsert() on model "User" cannot follow where(): it finds its row by the conflict columns, so the filter would be ignored. Remove the where() and name the row in conflictOn.',
  meta: { method: 'upsert', model: 'User' },
};

describe('upsert() after where()', () => {
  it('is refused, and nothing runs', async () => {
    const { collection, runtime } = createCollectionFor('User', withReturningCapability());

    await expect(
      collection.where({ name: 'Alice' }).upsert({
        create: { id: 1, name: 'Alice', email: 'a@b.com' },
        update: { name: 'Alice' },
        conflictOn: { id: 1 },
      }),
    ).rejects.toThrow(expect.objectContaining(refusal));
    expect(runtime.executions).toEqual([]);
  });

  it('is refused for a filter written as a callback', async () => {
    const { collection } = createCollectionFor('User', withReturningCapability());

    await expect(
      collection
        .where((user) => user.email.eq('a@b.com'))
        .upsert({
          create: { id: 1, name: 'Alice', email: 'a@b.com' },
          update: {},
          conflictOn: { id: 1 },
        }),
    ).rejects.toThrow(expect.objectContaining(refusal));
  });
});
