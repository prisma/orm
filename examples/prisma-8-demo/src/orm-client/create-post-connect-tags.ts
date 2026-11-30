import type { DemoOrm } from '../prisma/db';

export interface CreatePostConnectTagsInput {
  readonly id: string;
  readonly title: string;
  readonly userId: string;
  readonly tagIds: readonly string[];
}

/**
 * Many-to-many connect-in-create example: insert a new post and link it to
 * already-existing tags in the same nested mutation. Demonstrates
 * `t.connect([...])` on an N:M relation from inside a `create()` call —
 * the create-flow counterpart of the `connect-post-tags` update example.
 */
export async function ormClientCreatePostConnectTags(
  input: CreatePostConnectTagsInput,
  orm: DemoOrm,
) {
  return orm.Post.create({
    id: input.id,
    title: input.title,
    userId: input.userId,
    tags: (t) => t.connect(input.tagIds.map((id) => ({ id }))),
  });
}
