import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { all, and, or } from '../src/filters';
import { createChainingOrm, PostCollection } from './collection-chaining-fixture';
import { buildStiPolyContract, createMockRuntime, getTestContext } from './helpers';

describe('with', () => {
  it('returns what the function returns', () => {
    const { db } = createChainingOrm();
    const result = { applied: true };
    expect(db.Post.with(() => result)).toBe(result);
  });

  it('passes the receiver to the function', () => {
    const { db } = createChainingOrm();
    const posts = db.Post.recent();
    expect(posts.with((received) => received)).toBe(posts);
  });

  it.each([undefined, null, false, ''])(
    'returns the collection when the function returns %j',
    (empty) => {
      const { db } = createChainingOrm();
      const posts = db.Post.recent();
      expect(Reflect.apply(posts.with, posts, [() => empty])).toBe(posts);
    },
  );

  it.each([
    [0, 'A number that is 0 would drop a filter that was meant.'],
    [0n, 'A number that is 0 would drop a filter that was meant.'],
    [Number.NaN, 'A number that is 0 would drop a filter that was meant.'],
    [true, 'Any other value that is not a collection is a mistake in the function.'],
    ['text', 'Any other value that is not a collection is a mistake in the function.'],
  ])('refuses a function that returns %s', (result, reason) => {
    const { db } = createChainingOrm();
    expect(() => Reflect.apply(db.Post.with, db.Post, [() => result])).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        why: expect.stringContaining(reason),
        meta: expect.objectContaining({ problem: 'with-result-invalid' }),
      }),
    );
  });

  it('an applied where reaches the query plan', async () => {
    const { db, runtime } = createChainingOrm();
    await db.Post.all();
    await db.Post.where((p) => p.views.gte(100)).all();
    await db.Post.with((posts) => posts.where((p) => p.views.gte(100))).all();
    expect(runtime.executions).toHaveLength(3);
    const [unfiltered, direct, applied] = runtime.executions;
    expect(applied?.plan.ast).toBeDefined();
    expect(applied?.plan.ast).toEqual(direct?.plan.ast);
    expect(applied?.plan.ast).not.toEqual(unfiltered?.plan.ast);
  });
});

describe('where(all())', () => {
  it('records that every row is meant, adds no filter, and keeps the class', () => {
    const { db } = createChainingOrm();
    const everyPost = db.Post.where(all());
    expect(everyPost).toBeInstanceOf(PostCollection);
    expect(everyPost.state).toEqual({ ...db.Post.state, whereAll: true, whereCalled: true });
    expect(db.Post.state.whereAll).toBe(false);
  });

  it('records it from a callback that returns all()', () => {
    const { db } = createChainingOrm();
    expect(db.Post.where(() => all()).state).toEqual({
      ...db.Post.state,
      whereAll: true,
      whereCalled: true,
    });
  });

  it('is remembered by every later call', () => {
    const { db } = createChainingOrm();
    const everyPost = db.Post.where(all());
    for (const later of [
      everyPost.orderBy((p) => p.id.asc()),
      everyPost.select('id'),
      everyPost.include('author'),
      everyPost.where({ id: 1 }),
      everyPost.limit(1),
      everyPost.offset(1),
      everyPost.distinct('title'),
      everyPost.orderBy((p) => p.id.asc()).cursor({ id: 1 }),
      everyPost.orderBy((p) => p.title.asc()).distinctOn('title'),
      everyPost.forUpdate(),
      everyPost.with((posts) => posts.published()),
      everyPost.with(() => undefined),
    ]) {
      expect(later.state.whereAll).toBe(true);
    }
    expect(everyPost.where({ id: 1 }).state.filters).toHaveLength(1);
  });

  it('narrows nothing after a filter', () => {
    const { db } = createChainingOrm();
    const filtered = db.Post.where({ id: 1 });
    expect(filtered.where(all()).state).toEqual({
      ...filtered.state,
      whereAll: true,
      whereCalled: true,
    });
  });

  it('keeps the filter of a variant, before or after it', () => {
    const users = new Collection(
      {
        runtime: createMockRuntime(),
        context: { ...getTestContext(), contract: buildStiPolyContract() },
      },
      'User',
      { namespaceId: 'public' },
    );
    const admins = users.variant('admin' as never);
    expect(admins.where(all()).state).toEqual({
      ...admins.state,
      whereAll: true,
      whereCalled: true,
    });
    expect(users.where(all()).variant('admin' as never).state).toEqual({
      ...admins.state,
      whereAll: true,
      whereCalled: true,
    });
  });

  it.each<[string, () => { readonly state: { readonly whereAll: boolean } }]>([
    ['an empty and()', () => createChainingOrm().plain.Post.where(and())],
    [
      'a callback that returns an empty and()',
      () => createChainingOrm().plain.Post.where(() => and()),
    ],
    ['an empty object', () => createChainingOrm().plain.Post.where({})],
    ['all() inside or()', () => createChainingOrm().plain.Post.where((p) => or(all(), p.id.eq(1)))],
    ['all() inside and()', () => createChainingOrm().plain.Post.where(and(all()))],
  ])('is not recorded for %s', (_name, filtered) => {
    expect(filtered().state.whereAll).toBe(false);
  });

  it('makes a fragment for one model refuse the collection as its source', () => {
    const { plain } = createChainingOrm();
    const everyPost = plain.Post.where(all()) as unknown as typeof plain.Post;
    expect(() => everyPost.fragment((posts) => posts.limit(1))).toThrow(
      expect.objectContaining({ meta: expect.objectContaining({ state: 'where(all())' }) }),
    );
  });
});

describe('chained class methods', () => {
  it('run in order and keep the class', async () => {
    const { db, runtime } = createChainingOrm();
    const chained = db.Post.where({ title: 'x' }).published().recent().limit(5);
    expect(chained).toBeInstanceOf(PostCollection);
    await db.Post.all();
    await chained.all();
    await db.Post.where({ title: 'x' })
      .where((p) => p.views.gte(100))
      .orderBy((p) => p.views.desc())
      .limit(5)
      .all();
    expect(runtime.executions).toHaveLength(3);
    const [unchained, viaClass, viaBuiltIns] = runtime.executions;
    expect(viaClass?.plan.ast).toBeDefined();
    expect(viaClass?.plan.ast).toEqual(viaBuiltIns?.plan.ast);
    expect(viaClass?.plan.ast).not.toEqual(unchained?.plan.ast);
  });

  it('run after include', async () => {
    const { db, runtime } = createChainingOrm();
    const chained = db.Post.include('author').published();
    expect(chained).toBeInstanceOf(PostCollection);
    await db.Post.include('author').all();
    await chained.all();
    await db.Post.include('author')
      .where((p) => p.views.gte(100))
      .all();
    expect(runtime.executions).toHaveLength(3);
    const [unchained, viaClass, viaBuiltIns] = runtime.executions;
    expect(viaClass?.plan.ast).toBeDefined();
    expect(viaClass?.plan.ast).toEqual(viaBuiltIns?.plan.ast);
    expect(viaClass?.plan.ast).not.toEqual(unchained?.plan.ast);
  });
});
