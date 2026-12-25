import { textColumn } from '@internal/adapter-postgres/column-types';
import { describe, expect, it, vi } from 'vitest';
import { Collection } from '../../src/collection';
import { defineContract, field, model } from '../contract-builder';
import { buildTestContextFromContract, createMockRuntime } from '../helpers';

const label = () => field.column(textColumn);
const contract = defineContract({
  models: {
    User: model('User', { fields: { id: label().id(), label: label() } }),
    Log: model('Log', { fields: { label: label() } }),
  },
});

/** The calls the types refuse: untyped code can still make them. */
interface Untyped {
  select(): Untyped;
  where(filter: unknown): Untyped;
  create(data: unknown): Promise<unknown>;
  updateAll(data: unknown): PromiseLike<unknown>;
  deleteFirst(): Promise<unknown>;
  deleteAll(): PromiseLike<unknown>;
}

function withoutFields(modelName: 'User' | 'Log') {
  const runtime = createMockRuntime();
  const collection = new Collection(
    { runtime, context: buildTestContextFromContract(contract) },
    modelName,
    { namespaceId: 'public' },
  ) as unknown as Untyped;
  return { runtime, collection: collection.select() };
}

describe('a write that returns rows without a field', () => {
  it.each(['deleteFirst', 'deleteAll'] as const)('%s() deletes the rows', async (method) => {
    const { runtime, collection } = withoutFields('User');

    await collection.where({ id: 'a' })[method]();

    expect(runtime.executions.map(({ plan }) => plan.ast.kind)).toContain('delete');
  });

  describe('on a table with no key to read the rows back by', () => {
    it.each([
      ['create', (logs: Untyped) => logs.create({ label: 'a' }), {}],
      ['updateAll', (logs: Untyped) => logs.where({ label: 'a' }).updateAll({ label: 'b' }), [{}]],
    ])('%s() ends when the write has ended', async (_, write, rows) => {
      const { runtime, collection } = withoutFields('Log');
      let finish = (_: { affectedRows: number }) => {};
      vi.spyOn(runtime, 'execute').mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const ended = vi.fn();
      const written = Promise.resolve(write(collection)).finally(ended);
      await vi.waitFor(() => expect(runtime.execute).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve));
      expect(ended).not.toHaveBeenCalled();

      finish({ affectedRows: 1 });

      expect(await written).toEqual(rows);
    });

    it('create() rejects with the error of the write', async () => {
      const { runtime, collection } = withoutFields('Log');
      const failure = new Error('write failed');
      vi.spyOn(runtime, 'execute').mockRejectedValue(failure);

      await expect(collection.create({ label: 'a' })).rejects.toThrow(failure);
    });
  });
});
