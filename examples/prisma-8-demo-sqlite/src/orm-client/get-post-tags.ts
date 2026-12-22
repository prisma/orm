import { db } from '../prisma/db';

/**
 * Many-to-many include example: fetch a post along with its tags via the
 * Post.tags N:M relation. Demonstrates `.include('tags', ...)` traversing
 * the junction table transparently.
 */
export async function ormClientGetPostTags(postId: string) {
  return db.orm.Post.include('tags', (tag) =>
    tag.select('id', 'label').orderBy((t) => t.label.asc()),
  )
    .where({ id: postId })
    .first();
}
