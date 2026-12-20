import { describe, expect, it } from 'vitest';
import { createChainingOrm, PostCollection } from './collection-chaining-fixture';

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

  it.each([0, 0n, Number.NaN, true, 'text'])('refuses a function that returns %s', (result) => {
    const { db } = createChainingOrm();
    expect(() => Reflect.apply(db.Post.with, db.Post, [() => result])).toThrow(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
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

describe('everyRow', () => {
  it('returns the collection', () => {
    const { db } = createChainingOrm();
    expect(db.Post.everyRow()).toBe(db.Post);
  });

  it('is refused on a collection that has a filter', () => {
    const { db } = createChainingOrm();
    const posts: PostCollection = db.Post.published();
    expect(() => posts.everyRow()).toThrow(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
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
