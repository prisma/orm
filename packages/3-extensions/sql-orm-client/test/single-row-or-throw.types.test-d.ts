import { expectTypeOf, test } from 'vitest';
import { createChainingOrm } from './collection-chaining-fixture';

const { plain } = createChainingOrm();

test('required mutation terminals preserve selection and additional filters', () => {
  const post = plain.Post.whereUnique({ id: 1 }).where({ userId: 2 }).select('id', 'title');
  expectTypeOf(post.updateOrThrow({ title: 'Updated' })).resolves.toEqualTypeOf<{
    id: number;
    title: string;
  }>();
  expectTypeOf(post.deleteOrThrow()).resolves.toEqualTypeOf<{
    id: number;
    title: string;
  }>();
});

test('required mutation terminals refuse an unfiltered collection', () => {
  // @ts-expect-error A single-row update requires a filter.
  plain.Post.updateOrThrow({ title: 'Updated' });
  // @ts-expect-error A single-row delete requires a filter.
  plain.Post.deleteOrThrow();
});
