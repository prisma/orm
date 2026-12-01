import { describe, expect, expectTypeOf, it } from 'vitest';
import { createReturningCollectionFor } from './collection-fixtures';

describe('required single-row mutations', () => {
  it('returns only the selected fields from updateOrThrow', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[{ id: 7 }]]);
    const result = await collection
      .whereUnique({ id: 7 })
      .select('id')
      .updateOrThrow({ name: 'Ada' });
    expectTypeOf(result).toEqualTypeOf<{ id: number }>();
    expect(result).toEqual({ id: 7 });
    expect(runtime.executions).toHaveLength(1);
  });

  it('returns only the selected fields from deleteOrThrow', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[{ id: 7 }]]);
    const result = await collection.whereUnique({ id: 7 }).select('id').deleteOrThrow();
    expectTypeOf(result).toEqualTypeOf<{ id: number }>();
    expect(result).toEqual({ id: 7 });
    expect(runtime.executions).toHaveLength(1);
  });

  it('rejects an absent update with the native no-rows error', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[]]);
    await expect(
      collection.whereUnique({ id: 7 }).updateOrThrow({ name: 'Ada' }),
    ).rejects.toMatchObject({ code: 'RUNTIME.NO_ROWS' });
    expect(runtime.executions).toHaveLength(1);
  });

  it('rejects an absent delete with the native no-rows error', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[]]);
    await expect(collection.whereUnique({ id: 7 }).deleteOrThrow()).rejects.toMatchObject({
      code: 'RUNTIME.NO_ROWS',
    });
    expect(runtime.executions).toHaveLength(1);
  });

  it('does not change the nullable update and delete terminals', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[], []]);
    expect(await collection.whereUnique({ id: 7 }).update({ name: 'Ada' })).toBeNull();
    expect(await collection.whereUnique({ id: 7 }).delete()).toBeNull();
  });

  it('refuses incomplete unique keys before any statement can run', () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    expect(() => Reflect.apply(collection.whereUnique, collection, [{ id: undefined }])).toThrow();
    expect(runtime.executions).toHaveLength(0);
  });
});
