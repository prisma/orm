import type { QueryableRuntime } from '@prisma/orm-postgres/family-runtime';
import { sql } from '../prisma-no-emit/context';

export async function getUserPosts(userId: string, runtime: QueryableRuntime) {
  return runtime.query(
    sql.post
      .select('id', 'title', 'userId', 'createdAt')
      .where((f, fns) => fns.eq(f.userId, userId))
      .limit(100)
      .build(),
  );
}
