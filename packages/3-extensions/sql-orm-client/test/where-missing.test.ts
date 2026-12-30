import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { all, and } from '../src/filters';
import { createChainingOrm } from './collection-chaining-fixture';
import { buildStiPolyContract, createMockRuntime, getTestContext } from './helpers';

interface Writable {
  updateAll(data: Record<string, unknown>): PromiseLike<unknown>;
  updateAndCount(data: Record<string, unknown>): Promise<number>;
  updateFirst(data: Record<string, unknown>): Promise<unknown>;
  deleteAll(): PromiseLike<unknown>;
  deleteAndCount(): Promise<number>;
  deleteFirst(): Promise<unknown>;
}

function writable(collection: unknown): Writable {
  return blindCast<Writable, 'a JavaScript caller, which the types do not stop'>(collection);
}

const writes: ReadonlyArray<[string, (rows: Writable) => PromiseLike<unknown>]> = [
  ['updateAll', (rows) => rows.updateAll({ title: 'x' })],
  ['updateAndCount', (rows) => rows.updateAndCount({ title: 'x' })],
  ['updateFirst', (rows) => rows.updateFirst({ title: 'x' })],
  ['deleteAll', (rows) => rows.deleteAll()],
  ['deleteAndCount', (rows) => rows.deleteAndCount()],
  ['deleteFirst', (rows) => rows.deleteFirst()],
];

type Posts = ReturnType<typeof createChainingOrm>['plain']['Post'];

const emptyFilters: ReadonlyArray<[string, (posts: Posts) => unknown]> = [
  ['no where', (posts) => posts],
  ['where({})', (posts) => posts.where({})],
  ['where(and())', (posts) => posts.where(and())],
  ['a where callback that returns and() of an empty list', (posts) => posts.where(() => and())],
  ['where(and(and(), all()))', (posts) => posts.where(and(and(), all()))],
  ['a with that skipped its filter', (posts) => posts.with(() => undefined)],
];

function whereMissing(method: string) {
  return expect.objectContaining({
    code: 'ORM.WHERE_MISSING',
    message: `Cannot ${method} Post: its filter has no condition`,
    meta: { model: 'Post', method },
  });
}

async function attempt(write: () => PromiseLike<unknown>): Promise<unknown> {
  try {
    await write();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('a write that changes the matching rows needs a condition', () => {
  describe.each(emptyFilters)('after %s', (_name, filtered) => {
    it.each(writes)('%s throws ORM.WHERE_MISSING and sends nothing', async (method, write) => {
      const { plain, runtime } = createChainingOrm();
      expect(await attempt(() => write(writable(filtered(plain.Post))))).toEqual(
        whereMissing(method),
      );
      expect(runtime.executions).toHaveLength(0);
    });
  });

  it('deleteAll and updateAll throw when called, before they return a result', () => {
    const { plain } = createChainingOrm();
    expect(() => writable(plain.Post.where({})).deleteAll()).toThrow(whereMissing('deleteAll'));
    expect(() => writable(plain.Post.where({})).updateAll({ title: 'x' })).toThrow(
      whereMissing('updateAll'),
    );
  });

  it('tells a bulk write to add a condition, or to write where(all()) for every row', () => {
    const { plain } = createChainingOrm();
    expect(() => plain.Post.where({}).deleteAll()).toThrow(
      expect.objectContaining({
        why: 'deleteAll changes every row that matches the filter, and this filter has no conditions.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Add a where with at least one condition. To change every row on purpose, write where(all()) before deleteAll().',
          },
        ],
      }),
    );
  });

  it('tells a first-row write to add a condition, or to write where(all()) to choose from every row', async () => {
    const { plain } = createChainingOrm();
    await expect(plain.Post.where({}).updateFirst({ title: 'x' })).rejects.toThrow(
      expect.objectContaining({
        why: 'updateFirst changes the first row that matches the filter, and this filter has no conditions.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Add a where with at least one condition. To choose from every row on purpose, write where(all()) before updateFirst().',
          },
        ],
      }),
    );
  });

  it.each(writes)('%s runs after where(all())', async (_method, write) => {
    const { plain, runtime } = createChainingOrm();
    await write(writable(plain.Post.where(all())));
    expect(runtime.executions.length).toBeGreaterThan(0);
  });

  it.each(writes)(
    '%s runs after a real condition followed by where({})',
    async (_method, write) => {
      const { plain, runtime } = createChainingOrm();
      await write(writable(plain.Post.where({ id: 1 }).where({})));
      expect(runtime.executions.length).toBeGreaterThan(0);
    },
  );

  it('deleteAll after where(all()) sends a DELETE with no WHERE', async () => {
    const { plain, runtime } = createChainingOrm();
    await plain.Post.where(all()).deleteAll();
    expect(runtime.executions.map((execution) => execution.plan.ast)).toMatchObject([
      { kind: 'delete', where: undefined },
    ]);
  });

  it('deleteFirst after where(all()) chooses from every row, in order', async () => {
    const { plain, runtime } = createChainingOrm();
    runtime.setNextResults([[{ id: 7, title: 'x' }], [{ id: 7, title: 'x' }]]);
    await plain.Post.where(all())
      .orderBy((p) => p.id.asc())
      .select('id', 'title')
      .deleteFirst();
    const [chosen, deleted] = runtime.executions.map((execution) => execution.plan.ast);
    expect(chosen).toMatchObject({
      kind: 'select',
      where: undefined,
      orderBy: [{ dir: 'asc', expr: { column: 'id' } }],
      limit: 1,
    });
    expect(deleted).toMatchObject({ kind: 'delete', where: { right: { value: 7 } } });
  });
});

describe('a variant does not count as a condition', () => {
  function users() {
    const runtime = createMockRuntime();
    const collection = new Collection(
      { runtime, context: { ...getTestContext(), contract: buildStiPolyContract() } },
      'User',
      { namespaceId: 'public' },
    );
    return { runtime, admins: collection.variant('admin' as never) };
  }

  it.each(writes)('%s after variant() alone throws ORM.WHERE_MISSING', async (method, write) => {
    const { runtime, admins } = users();
    expect(await attempt(() => write(writable(admins)))).toEqual(
      expect.objectContaining({
        code: 'ORM.WHERE_MISSING',
        message: `Cannot ${method} Admin: its filter has no condition`,
        why: expect.stringContaining(
          'A variant names a kind of row, and does not count as a condition.',
        ),
      }),
    );
    expect(runtime.executions).toHaveLength(0);
  });

  it('variant().where({}) is refused too', () => {
    const { admins } = users();
    expect(() => writable(admins.where({})).deleteAll()).toThrow(
      expect.objectContaining({ code: 'ORM.WHERE_MISSING' }),
    );
  });

  it('variant().where(all()).deleteAll() deletes every row of the variant', async () => {
    const { runtime, admins } = users();
    await writable(admins.where(all())).deleteAll();
    expect(runtime.executions.map((execution) => execution.plan.ast)).toMatchObject([
      { kind: 'delete', where: { left: { column: 'kind' }, right: { value: 'admin' } } },
    ]);
  });
});
