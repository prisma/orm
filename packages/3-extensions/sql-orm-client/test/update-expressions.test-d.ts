import { expectTypeOf, test } from 'vitest';
import { createChainingOrm } from './collection-chaining-fixture';

test('update expressions preserve selected result and column codec types', async () => {
  const { db } = createChainingOrm();
  const result = await db.Post.whereUnique({ id: 1 })
    .select('id', 'views')
    .updateOrThrow((post, { fns }) => ({
      views: fns.raw`${post.views} + 1`.returns('pg/int4@1'),
      title: 'Updated',
    }));
  expectTypeOf(result).not.toBeAny();
  expectTypeOf(result).toEqualTypeOf<{ id: number; views: number }>();
  const rows = await db.Post.where({ userId: 1 })
    .select('id')
    .updateAll((post) => ({ views: post.views }));
  expectTypeOf(rows).not.toBeAny();
  expectTypeOf(rows).toEqualTypeOf<{ id: number }[]>();
  // @ts-expect-error a text expression cannot update an integer field
  db.Post.whereUnique({ id: 1 }).update((post) => ({ views: post.title }));
  // @ts-expect-error update callbacks reject unknown fields
  db.Post.whereUnique({ id: 1 }).update(() => ({ missing: 1 }));
  // @ts-expect-error update callbacks do not remove the filter requirement
  db.Post.update((post) => ({ views: post.views }));
  // @ts-expect-error create has no update-expression callback surface
  db.Post.create((post) => ({ views: post.views }));
});
