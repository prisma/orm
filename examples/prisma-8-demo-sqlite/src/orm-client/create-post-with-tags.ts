import { db } from '../prisma/db';

export interface CreatePostWithTagsInput {
  readonly id: string;
  readonly title: string;
  readonly userId: string;
  readonly tags: ReadonlyArray<{ readonly label: string }>;
}

/**
 * Many-to-many nested create example: insert a new post and simultaneously
 * create + link new tags via the callback mutator. Demonstrates
 * `t.create([...])` on an N:M relation from inside a `create()` call.
 */
export async function ormClientCreatePostWithTags(input: CreatePostWithTagsInput) {
  return db.orm.Post.create({
    id: input.id,
    title: input.title,
    userId: input.userId,
    tags: (t) =>
      t.create(
        input.tags.map((tag) => ({
          label: tag.label,
        })),
      ),
  });
}
