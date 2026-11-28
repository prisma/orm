import type { DemoOrm } from '../prisma/db';

/**
 * Many-to-many reverse-direction include example: fetch a tag along with the
 * posts that carry it via the Tag.posts N:M relation — the same PostTag
 * junction as Post.tags, walked from the other side.
 */
export async function ormClientGetTagPosts(tagId: string, orm: DemoOrm) {
  return orm.Tag.select('id', 'label')
    .include('posts', (post) => post.select('id', 'title').orderBy((p) => p.title.asc()))
    .where({ id: tagId })
    .first();
}
