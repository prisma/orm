import type { DemoOrm } from '../prisma/db';

/**
 * Many-to-many connect example: link existing tags to a post via the
 * callback mutator. Inserts junction rows for each tag id supplied; does
 * not create new tags. Returns the post with its updated tag list included.
 */
export async function ormClientConnectPostTags(
  postId: string,
  tagIds: readonly string[],
  orm: DemoOrm,
) {
  return orm.Post.where({ id: postId })
    .select('id', 'title')
    .include('tags', (tag) => tag.select('id', 'label').orderBy((t) => t.label.asc()))
    .updateFirst({
      tags: (t) => t.connect(tagIds.map((id) => ({ id }))),
    });
}
