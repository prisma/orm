import { textColumn } from '@internal/adapter-postgres/column-types';
import { describe, expect, it, vi } from 'vitest';
import { Collection } from '../../src/collection';
import { defineContract, field, model, rel } from '../contract-builder';
import { buildTestContextFromContract, createMockRuntime } from '../helpers';

const label = () => field.column(textColumn);
const User = model('User', { fields: { id: label().id(), label: label() } });
const Log = model('Log', {
  fields: { label: label(), userId: label().optional().column('user_id') },
  relations: { user: rel.belongsTo(User, { from: 'userId', to: 'id' }) },
});
const contract = defineContract({ models: { User, Log } });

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

function returnedBy(ast: unknown): readonly string[] {
  return ((ast as { returning?: readonly { alias: string }[] }).returning ?? [])
    .map(({ alias }) => alias)
    .sort();
}

describe('a write that returns rows without a field', () => {
  it.each([
    ['deleteFirst', {}],
    ['deleteAll', [{}]],
  ] as const)('%s() deletes the row and returns it', async (method, returned) => {
    const { runtime, collection } = withoutFields('User');
    runtime.setNextStats([{ affectedRows: 1 }]);

    const rows = await collection.where({ id: 'a' })[method]();

    expect({ rows, sent: runtime.executions.map(({ plan }) => plan.ast.kind) }).toEqual({
      rows: returned,
      sent: ['delete'],
    });
  });

  it.each([
    ['deleteFirst', null],
    ['deleteAll', []],
  ] as const)('%s() returns no row when it finds none', async (method, returned) => {
    const { collection } = withoutFields('User');

    expect(await collection.where({ id: 'a' })[method]()).toEqual(returned);
  });

  it('deleteAll() ends when the delete has ended', async () => {
    const { runtime, collection } = withoutFields('User');
    let finish = (_: { affectedRows: number }) => {};
    vi.spyOn(runtime, 'execute').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const ended = vi.fn();
    const deleted = Promise.resolve(collection.where({ id: 'a' }).deleteAll()).finally(ended);
    await vi.waitFor(() => expect(runtime.execute).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve));
    expect(ended).not.toHaveBeenCalled();

    finish({ affectedRows: 1 });

    expect(await deleted).toEqual([{}]);
  });

  it('deleteAll() rejects with the error of the delete', async () => {
    const { runtime, collection } = withoutFields('User');
    const failure = new Error('delete failed');
    vi.spyOn(runtime, 'execute').mockRejectedValue(failure);

    await expect(Promise.resolve(collection.where({ id: 'a' }).deleteAll())).rejects.toThrow(
      failure,
    );
  });

  it.each(['User', 'Log'] as const)(
    'create() and updateAll() on %s return the whole row',
    async (modelName) => {
      const { runtime, collection } = withoutFields(modelName);
      const columns = modelName === 'User' ? ['id', 'label'] : ['label', 'user_id'];
      const stored = { id: 'a', label: 'x', user_id: null };
      runtime.setNextResults([[stored], [stored]]);

      await collection.create(modelName === 'User' ? { id: 'a', label: 'x' } : { label: 'x' });
      await collection.where({ label: 'x' }).updateAll({ label: 'y' });

      expect(
        runtime.executions.map(({ operation, plan }) => ({
          operation,
          returning: returnedBy(plan.ast),
        })),
      ).toEqual([
        { operation: 'query', returning: columns },
        { operation: 'query', returning: columns },
      ]);
    },
  );

  it('create() with a nested write returns the row of a table without a key', async () => {
    const { runtime, collection } = withoutFields('Log');
    runtime.setNextResults([[{ id: 'u' }], [{ label: 'a', user_id: 'u' }]]);

    const row = await collection.create({
      label: 'a',
      user: (user: Untyped) => user.create({ id: 'u', label: 'b' }),
    });

    expect(row).toEqual({ label: 'a', userId: 'u' });
  });
});
