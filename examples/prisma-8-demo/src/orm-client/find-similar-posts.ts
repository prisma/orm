import type { ModelAccessor } from '@prisma/orm-postgres/orm-client';
import { NotFoundError } from '../errors';
import type { Contract } from '../prisma/contract';
import type { DemoOrm } from '../prisma/db';

export async function ormClientFindSimilarPosts(postId: string, limit: number, orm: DemoOrm) {
  const toPost = await orm.Post.select('embedding').first({ id: postId });
  if (!toPost) {
    throw new NotFoundError(`Post not found: ${postId}`);
  }

  const { embedding } = toPost;
  if (!embedding) {
    return [];
  }

  const cosineDistanceFrom = (fromPost: ModelAccessor<Contract, 'Post'>) =>
    fromPost.embedding.cosineDistance(embedding);

  return orm.Post.where((p) => p.id.neq(postId))
    .where((p) => cosineDistanceFrom(p).lt(1))
    .orderBy((p) => cosineDistanceFrom(p).asc())
    .select('id', 'title', 'userId')
    .include('user', (user) => user.select('id', 'email'))
    .limit(limit)
    .all();
}
