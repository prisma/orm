import type { Shape } from '@prisma/orm-postgres/family-contract/types';
import type { Models } from '../prisma/contract.d';
import type { DemoOrm } from '../prisma/db';

/**
 * The API response contract for a user profile, declared from the model:
 * every scalar except `email`, plus each post's `id`, `title`, and `tags`.
 * The query inside `ormClientGetUserProfile` is an implementation detail;
 * the compiler checks its result against this type at the `return`.
 */
export type UserProfile = Shape<
  Models.public_User,
  { '-': 'email'; posts: { '+': 'id' | 'title' | 'tags' } }
>;

export async function ormClientGetUserProfile(
  userId: string,
  orm: DemoOrm,
): Promise<UserProfile | null> {
  const user = await orm.User.where({ id: userId })
    .include('posts', (posts) =>
      posts
        .orderBy((post) => post.createdAt.asc())
        .include('tags', (tags) => tags.orderBy((tag) => tag.label.asc())),
    )
    .first();
  if (user === null) return null;
  const { email: _email, ...rest } = user;
  return { ...rest, posts: user.posts.map(({ id, title, tags }) => ({ id, title, tags })) };
}
