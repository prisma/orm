import { BinaryExpr, ColumnRef } from '@internal/sql-relational-core/ast';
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

  it('names the field, the reason and both ways out', async () => {
    expect(await refusal(({ Post }) => Post.where({ title: undefined }))).toMatchObject({
      message: 'Cannot filter Post on title: its value is undefined',
      why: 'Leaving the field out would match rows the filter does not name.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If title is required, check it before the query. If the filter is optional, write .with((q) => title !== undefined && q.where({ title })), which matches more rows when there is no value. To match rows that have no value, pass null.',
        },
      ],
    });
  });

  it.each<[string, (client: Client) => unknown, string]>([
    [
      'first',
      ({ Post }) => Post.first({ title: undefined }),
      'Check title before the query: without it, first could return any row. To match rows that have no value, pass null.',
    ],
    [
      'firstOrThrow',
      ({ Post }) => Post.firstOrThrow({ title: undefined }),
      'Check title before the query: without it, firstOrThrow could return any row. To match rows that have no value, pass null.',
    ],
    [
      'whereUnique',
      ({ Post }) => Post.whereUnique({ id: undefined }),
      'Check id before the call: whereUnique names one row by its values. Leave the field out if it is not one of them.',
    ],
    [
      'connect',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.connect({ id: undefined }),
        }),
      'Check id before the call: connect names one row by its values. Leave the field out if it is not one of them.',
    ],
    [
      'a nested where',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.where({ id: undefined }).deleteAll(),
        }),
      'If id is required, check it before the query. If the filter is optional, call where only when there is a value, as in id !== undefined ? rows.where({ id }).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none. To match rows that have no value, pass null.',
    ],
  ])('%s does not suggest with, which is wrong or missing there', async (_name, call, advice) => {
    expect(await refusal(call)).toMatchObject({
      nextActions: [{ kind: 'user-choice', label: advice }],
    });
  });

  it('a relation filter puts the whole relation condition inside with', async () => {
    expect(
      await refusal(({ User }) =>
        User.where((user: Row) => user['posts']?.['some']?.({ title: undefined })),
      ),
    ).toMatchObject({
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If title is required, check it before the query. If the filter is optional, put the whole relation condition inside with: .with((q) => title !== undefined && q.where((row) => row.posts.some({ title }))). To match rows that have no value, pass null.',
        },
      ],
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

  it.each([null, false, '', 0, 'title', [], new Map([['id', 1]]), new Set(['id']), new Date(0)])(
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

  it('a promise is refused, and the advice says to await it', async () => {
    const buildFilter = async () => ({ id: 1 });
    expect(await refusal(({ Post }) => Post.where(buildFilter()))).toMatchObject({
      message: 'Cannot filter Post: where was given a promise, not a filter',
      nextActions: [{ kind: 'user-choice', label: 'Await the promise, and pass its result.' }],
      meta: { model: 'Post', method: 'where', problem: 'not-a-filter' },
    });
    expect(
      await refusal(({ User }) =>
        User.where((user: Row) => user['posts']?.['some']?.(buildFilter())),
      ),
    ).toMatchObject({ meta: { method: 'some', problem: 'not-a-filter' } });
  });

  it('an instance of a class is a filter, as its type is', () => {
    class Wanted {
      readonly title = 'x';
    }
    const { Post } = createChainingOrm().plain;
    expect(Post.where(new Wanted()).state).toEqual(Post.where({ title: 'x' }).state);
  });

  it.each<[string, (client: Client) => unknown, string]>([
    [
      'where',
      ({ Post }) => Post.where(undefined),
      'Pass an object or a function, and check it before the call if it may be missing. If the filter is optional, write .with((q) => filter != null && q.where(filter)), which matches more rows when there is no filter.',
    ],
    [
      'where with a Map',
      ({ Post }) => Post.where(blindCast<Filter, 'a JavaScript caller'>(new Map([['id', 1]]))),
      'Pass an object or a function.',
    ],
    [
      'where with a list',
      ({ Post }) =>
        Post.where(blindCast<Filter, 'a JavaScript caller'>([{ title: 'a' }, { title: 'b' }])),
      'Pass one object. For several conditions, use or(…) in a callback.',
    ],
    [
      'first',
      ({ Post }) => Post.first(undefined),
      'Pass an object or a function, and check it before the call if it may be missing. To read the first row, call first() without an argument.',
    ],
    [
      'some',
      ({ User }) => User.where((user: Row) => user['posts']?.['some']?.(undefined)),
      'Pass an object or a function, and check it before the call if it may be missing. For any related row, call some() without an argument.',
    ],
    [
      'every',
      ({ User }) => User.where((user: Row) => user['posts']?.['every']?.(undefined)),
      'Pass an object or a function, and check it before the call if it may be missing.',
    ],
    [
      'count with an undefined field',
      ({ User }) =>
        User.orderBy((user) =>
          blindCast<{ desc(): unknown }, 'count returns an orderable'>(
            user['posts']?.['count']?.({ title: undefined }),
          ).desc(),
        ),
      'If title is required, check it before the query. If the filter is optional, put the whole order inside with: .with((q) => title !== undefined && q.orderBy((row) => row.posts.count({ title }).desc())). To match rows that have no value, pass null.',
    ],
    [
      'connect',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.connect(undefined),
        }),
      'Pass an object with the values of a key, as in connect({ id: 1 }), and check it before the call if it may be missing.',
    ],
    [
      'disconnect with undefined',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          tags: (tags: LooseRelationMutator) => tags.disconnect(undefined),
        }),
      'Check the criteria before the call. Where the relation allows it, disconnect() without an argument unlinks every related row.',
    ],
    [
      'disconnect with a promise',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          tags: (tags: LooseRelationMutator) => tags.disconnect(Promise.resolve([{ id: 1 }])),
        }),
      'Await the promise, and pass its result.',
    ],
    [
      'disconnect with an object',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          tags: (tags: LooseRelationMutator) => tags.disconnect({ id: 1 }),
        }),
      'Pass a list, as in disconnect([{ id: 1 }]). Where the relation allows it, disconnect() without an argument unlinks every related row.',
    ],
    [
      'a nested where',
      ({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: LooseRelationMutator) => posts.where({ id: undefined }).deleteAll(),
        }),
      'If id is required, check it before the query. If the filter is optional, call where only when there is a value, as in id !== undefined ? rows.where({ id }).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none. To match rows that have no value, pass null.',
    ],
  ])('the advice for %s', async (_name, call, advice) => {
    expect(await refusal(call)).toMatchObject({
      nextActions: [{ kind: 'user-choice', label: advice }],
    });
  });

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
    const { User } = createChainingOrm().plain;
    const related = BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id'));
    const [some] = User.where((user) => user.posts.some()).state.filters;
    const [none] = User.where((user) => user.posts.none()).state.filters;
    const [count] = User.orderBy((user) => user.posts.count().desc()).state.orderBy ?? [];
    expect(some).toMatchObject({ kind: 'exists', notExists: false, subquery: { where: related } });
    expect(none).toMatchObject({ kind: 'exists', notExists: true, subquery: { where: related } });
    expect(count?.expr).toMatchObject({ kind: 'subquery', query: { where: related } });
  });
});

describe('disconnect without an argument', () => {
  it('still builds, also after variant', () => {
    const narrowed = { state: { variantValue: 'x' }, modelName: 'Post' };
    const related = { state: {}, modelName: 'Post', variant: () => narrowed };
    const mutator = createRelationMutator(
      blindCast<never, 'disconnect reads only the state and the model name'>(related),
    );
    expect(mutator.disconnect()).toEqual({ kind: 'disconnect' });
    const variant = blindCast<{ variant(value: string): { disconnect(): unknown } }, 'a variant'>(
      mutator,
    ).variant('x');
    expect(variant.disconnect()).toEqual({ kind: 'disconnect', state: narrowed.state });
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

  it.each<[string, unknown, string, string]>([
    [
      'undefined',
      undefined,
      'Pass an object with a value for each field of the order, as in cursor({ id: lastId }).',
      'undefined-filter-value',
    ],
    [
      'a promise',
      Promise.resolve({ id: 1 }),
      'Await the promise, and pass its result.',
      'not-a-filter',
    ],
    [
      'a Map',
      new Map([['id', 1]]),
      'Pass an object with a value for each field of the order, as in cursor({ id: lastId }).',
      'not-a-filter',
    ],
  ])('refuses %s', async (_name, values, advice, problem) => {
    expect(
      await refusal((client) =>
        ordered(client).cursor(blindCast<Filter, 'a JavaScript caller'>(values)),
      ),
    ).toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      nextActions: [{ kind: 'user-choice', label: advice }],
      meta: { model: 'Post', method: 'cursor', problem },
    });
  });

  it('an empty cursor leaves the collection unchanged', () => {
    const posts = ordered(untyped());
    expect(posts.cursor({})).toBe(posts);
  });
});
