import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { createRelationMutator } from '../src/relation-mutator';
import { createChainingOrm } from './collection-chaining-fixture';

type Filter = Record<string, unknown>;
type FieldConditions = Record<string, (...operands: unknown[]) => unknown>;
type Row = Record<string, FieldConditions>;

interface LooseRelationMutator {
  where(filter: unknown): LooseRelationMutator;
  connect(criteria: unknown): unknown;
  disconnect(...criteria: unknown[]): unknown;
  deleteAll(): unknown;
}

interface LooseCollection {
  where(filter: unknown): LooseCollection;
  whereUnique(filter: unknown): LooseCollection;
  first(...args: unknown[]): Promise<unknown>;
  firstOrThrow(...args: unknown[]): Promise<unknown>;
  orderBy(order: (row: Row) => unknown): LooseCollection;
  cursor(values: Filter): LooseCollection;
  include(name: string, refine: (rows: LooseCollection) => unknown): LooseCollection;
  readonly prepared: {
    first(filter: unknown): unknown;
    firstOrThrow(filter: unknown): unknown;
  };
  updateFirst(data: Record<string, unknown>): Promise<unknown>;
  deleteAll(): unknown;
}

/** The client as a JavaScript caller sees it: no argument is checked. */
function untyped() {
  const { plain, runtime } = createChainingOrm();
  const { Post, User } = blindCast<
    { Post: LooseCollection; User: LooseCollection },
    'the calls in this file are the ones the types refuse'
  >(plain);
  return { Post, User, runtime };
}

type Client = ReturnType<typeof untyped>;

async function refusal(call: (client: Client) => unknown) {
  const client = untyped();
  let error: unknown;
  try {
    await call(client);
  } catch (caught) {
    error = caught;
  }
  expect(client.runtime.executions).toHaveLength(0);
  expect(error).toBeInstanceOf(Error);
  return error;
}

const undefinedFilter = (model: string, field: string, method: string) =>
  expect.objectContaining({
    code: 'ORM.ARGUMENT_INVALID',
    meta: expect.objectContaining({ model, field, method, problem: 'undefined-filter-value' }),
  });

describe('an object filter with a field whose value is undefined', () => {
  it.each<[string, string, string, string, (client: Client) => unknown]>([
    ['where', 'Post', 'id', 'where', ({ Post }) => Post.where({ id: undefined })],
    [
      'where before a write',
      'Post',
      'id',
      'where',
      ({ Post }) => Post.where({ id: undefined }).deleteAll(),
    ],
    [
      'where, next to a field with a value',
      'Post',
      'userId',
      'where',
      ({ Post }) => Post.where({ userId: undefined, title: 'x' }).deleteAll(),
    ],
    ['first', 'Post', 'title', 'first', ({ Post }) => Post.first({ title: undefined })],
    [
      'firstOrThrow',
      'Post',
      'title',
      'firstOrThrow',
      ({ Post }) => Post.firstOrThrow({ title: undefined }),
    ],
    [
      'prepared.first',
      'Post',
      'title',
      'first',
      ({ Post }) => Post.prepared.first({ title: undefined }),
    ],
    [
      'prepared.firstOrThrow',
      'Post',
      'title',
      'firstOrThrow',
      ({ Post }) => Post.prepared.firstOrThrow({ title: undefined }),
    ],
    [
      'where in an include refinement',
      'Post',
      'title',
      'where',
      ({ User }) => User.include('posts', (posts) => posts.where({ title: undefined })),
    ],
    ['whereUnique', 'Post', 'id', 'whereUnique', ({ Post }) => Post.whereUnique({ id: undefined })],
    [
      'whereUnique, next to a complete key',
      'Post',
      'title',
      'whereUnique',
      ({ Post }) => Post.whereUnique({ id: 1, title: undefined }),
    ],
    ...(['some', 'every', 'none'] as const).map(
      (method): [string, string, string, string, (client: Client) => unknown] => [
        method,
        'Post',
        'title',
        method,
        ({ User }) =>
          User.where((user: Row) => user['posts']?.[method]?.({ title: undefined, views: 1 })),
      ],
    ),
    [
      'count',
      'Post',
      'title',
      'count',
      ({ User }) =>
        User.orderBy((user) =>
          blindCast<{ desc(): unknown }, 'count returns an orderable'>(
            user['posts']?.['count']?.({ title: undefined }),
          ).desc(),
        ),
    ],
    [
      'where on a relation mutator',
      'Post',
      'title',
      'where',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.where({ title: undefined }).deleteAll(),
        }),
    ],
    [
      'connect',
      'Post',
      'title',
      'connect',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.connect({ id: 1, title: undefined }),
        }),
    ],
    [
      'disconnect',
      'Tag',
      'name',
      'disconnect',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          tags: (tags: LooseRelationMutator) => tags.disconnect([{ id: 1, name: undefined }]),
        }),
    ],
  ])('%s is refused', async (_name, model, field, method, call) => {
    expect(await refusal(call)).toEqual(undefinedFilter(model, field, method));
  });

  it('names the field, the reason and both fixes', async () => {
    expect(await refusal(({ Post }) => Post.where({ title: undefined }))).toMatchObject({
      message: 'Cannot filter Post on title: its value is undefined',
      why: 'Leaving the field out would match rows the filter does not name.',
      fix: 'If title is required, check it before the query. If the filter is optional, write .with((q) => title !== undefined && q.where({ title })), which matches more rows when there is no value. To match rows that have no value, pass null.',
    });
  });

  it.each<[string, (client: Client) => unknown]>([
    ['first', ({ Post }) => Post.first({ title: undefined })],
    ['firstOrThrow', ({ Post }) => Post.firstOrThrow({ title: undefined })],
    ['whereUnique', ({ Post }) => Post.whereUnique({ id: undefined })],
    [
      'connect',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.connect({ id: undefined }),
        }),
    ],
    [
      'a nested where',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.where({ id: undefined }).deleteAll(),
        }),
    ],
  ])('%s does not suggest with, which is wrong or missing there', async (_name, call) => {
    expect(await refusal(call)).toMatchObject({
      fix: expect.not.stringContaining('.with('),
    });
  });

  it('a relation filter puts the whole relation condition inside with', async () => {
    expect(
      await refusal(({ User }) =>
        User.where((user: Row) => user['posts']?.['some']?.({ title: undefined })),
      ),
    ).toMatchObject({
      fix: 'If title is required, check it before the query. If the filter is optional, put the whole relation condition inside with: .with((q) => title !== undefined && q.where((row) => row.posts.some({ title }))). To match rows that have no value, pass null.',
    });
  });

  it('is reported before a name that is not a field', async () => {
    expect(await refusal(({ Post }) => Post.where({ nope: 1, title: undefined }))).toEqual(
      undefinedFilter('Post', 'title', 'where'),
    );
  });
});

describe('an argument that was passed and is undefined, or is no filter at all', () => {
  it.each(['some', 'every', 'none', 'count'])('%s refuses undefined', async (method) => {
    expect(
      await refusal(({ User }) => User.where((user: Row) => user['posts']?.[method]?.(undefined))),
    ).toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      message: `Cannot filter Post: ${method} was given undefined, not a filter`,
      meta: { model: 'Post', relation: 'posts', method, problem: 'undefined-filter-value' },
    });
  });

  it.each([null, false, '', 0, 'title', []])(
    'where, first and some refuse %j',
    async (argument) => {
      const refused = (method: string) =>
        expect.objectContaining({
          code: 'ORM.ARGUMENT_INVALID',
          meta: expect.objectContaining({ method, problem: 'not-a-filter' }),
        });
      expect(await refusal(({ Post }) => Post.where(argument))).toEqual(refused('where'));
      expect(await refusal(({ Post }) => Post.first(argument))).toEqual(refused('first'));
      expect(
        await refusal(({ User }) => User.where((user: Row) => user['posts']?.['some']?.(argument))),
      ).toEqual(refused('some'));
    },
  );

  it.each<[string, (client: Client) => unknown]>([
    ['where', ({ Post }) => Post.where(undefined)],
    ['first', ({ Post }) => Post.first(undefined)],
    ['firstOrThrow', ({ Post }) => Post.firstOrThrow(undefined)],
    ['prepared.first', ({ Post }) => Post.prepared.first(undefined)],
    ['prepared.firstOrThrow', ({ Post }) => Post.prepared.firstOrThrow(undefined)],
  ])('%s refuses undefined', async (_name, call) => {
    expect(await refusal(call)).toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      meta: { model: 'Post', problem: 'undefined-filter-value' },
    });
  });

  it.each([undefined, null])('disconnect refuses %s, which would unlink every row', async (all) => {
    const disconnect = (criteria: unknown) => (client: Client) =>
      client.User.where({ id: 1 }).updateFirst({
        posts: (posts: LooseRelationMutator) => posts.disconnect(criteria),
      });
    expect(await refusal(disconnect(all))).toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      meta: { method: 'disconnect', model: 'Post' },
    });
  });

  it('first() and first(undefined, configure) still read the first row', async () => {
    const { Post, runtime } = untyped();
    await Post.first();
    await Post.first(undefined, () => {});
    expect(runtime.executions).toHaveLength(2);
  });

  it('some(), none() and count() without an argument still mean any related row', () => {
    const { User } = untyped();
    expect(() => User.where((user: Row) => user['posts']?.['some']?.())).not.toThrow();
    expect(() => User.where((user: Row) => user['posts']?.['none']?.())).not.toThrow();
    expect(() =>
      User.orderBy((user) =>
        blindCast<{ desc(): unknown }, 'count returns an orderable'>(
          user['posts']?.['count']?.(),
        ).desc(),
      ),
    ).not.toThrow();
  });
});

describe('disconnect without an argument', () => {
  it('still builds, also after variant', () => {
    const related = { state: {}, modelName: 'Post', variant: () => related };
    const mutator = createRelationMutator(
      blindCast<never, 'disconnect reads only the state and the model name'>(related),
    );
    expect(mutator.disconnect()).toEqual({ kind: 'disconnect' });
    const variant = blindCast<{ variant(value: string): { disconnect(): unknown } }, 'a variant'>(
      mutator,
    ).variant('x');
    expect(variant.disconnect()).toEqual({ kind: 'disconnect', state: {} });
  });
});

describe('cursor', () => {
  const ordered = ({ Post }: Client) =>
    Post.orderBy((post) => blindCast<{ asc(): unknown }, 'a field is orderable'>(post['id']).asc());

  it.each([{ id: undefined }, { id: 1, title: undefined }])('refuses %o', async (values) => {
    expect(await refusal((client) => ordered(client).cursor(values))).toMatchObject({
      code: 'ORM.CURSOR_VALUE_MISSING',
      meta: { model: 'Post', method: 'cursor' },
    });
  });

  it('an empty cursor leaves the collection unchanged', () => {
    const posts = ordered(untyped());
    expect(posts.cursor({})).toBe(posts);
  });
});
