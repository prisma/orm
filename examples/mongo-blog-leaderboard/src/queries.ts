import { acc } from '@prisma/orm-mongo/query-builder';
import type { Db } from './db';

/**
 * Authors ranked by post count, plus the most recent post date and an embedded
 * `author` document resolved via `$lookup`.
 *
 * Demonstrates the Mongo pipeline DSL terminating in `.build()`, run with `db.query(plan)`.
 */
export async function getAuthorLeaderboard(db: Db) {
  const leaderboard = db.mql
    .from('posts')
    .group((f) => ({
      _id: f.authorId,
      postCount: acc.count(),
      latestPost: acc.max(f.createdAt),
    }))
    .sort({ postCount: -1 })
    .lookup((from) =>
      from('users')
        .on((local, foreign) => ({
          local: local._id,
          foreign: foreign._id,
        }))
        .as('author'),
    )
    .build();

  return db.query(leaderboard);
}
