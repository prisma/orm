import { db } from '../prisma/db';

/**
 * Relational ORM example: fetch a user along with their posts in a single
 * call. Demonstrates `.include('posts', ...)` traversing the
 * `User → Post` hasMany relation declared in `prisma/contract.ts`.
 */
export async function ormClientGetUserPosts(userId: string, limit: number) {
  return db.orm.User.include('posts', (post) =>
    post.orderBy((p) => p.createdAt.desc()).limit(limit),
  )
    .where({ id: userId })
    .first();
}
