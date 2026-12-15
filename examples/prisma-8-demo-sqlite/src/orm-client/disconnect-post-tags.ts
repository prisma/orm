import { db } from '../prisma/db';

/**
 * Many-to-many disconnect example: unlink tags from a post by deleting the
 * corresponding junction rows. Returns the post with its remaining tags.
 */
export async function ormClientDisconnectPostTags(postId: string, tagIds: readonly string[]) {
  return db.orm.Post.where({ id: postId })
    .include('tags', (tag) => tag.select('id', 'label').orderBy((t) => t.label.asc()))
    .updateFirst({
      tags: (t) => t.disconnect(tagIds.map((id) => ({ id }))),
    });
}
