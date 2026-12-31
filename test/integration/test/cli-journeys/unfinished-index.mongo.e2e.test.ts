/**
 * Journey (MongoDB): `db sign` refuses while MongoDB is still creating an index of the contract, and signs once the index is finished.
 */

import { timeouts } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { runDbSign } from '../utils/journey-test-helpers';
import { begin, useMongoJourneys, useSchema } from '../utils/mongo-stored-name-journeys';

const postPsl = (index: string) => `// use prisma-8

model Post {
  id   ObjectId @id @map("_id")
  slug String${index}

  @@map("posts")
}
`;

describe('Journey (MongoDB): db sign and an unfinished index', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = useMongoJourneys('mongo-unfinished-index', [
    '--setParameter',
    'enableTestCommands=1',
  ]);

  it('refuses while MongoDB is still creating the index, and signs once it is finished', async () => {
    const journey = project('unfinished_index');
    await begin(journey, 'db update', postPsl(''), 'start');
    const posts = journey.db.collection('posts');
    await posts.insertMany([{ slug: 'a' }, { slug: 'b' }]);
    await useSchema(journey, postPsl(' @unique(map: "slug_1")'), 'with the index');
    const holdIndexes = (mode: 'alwaysOn' | 'off') =>
      journey.db.admin().command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });
    const signatures = () => journey.db.collection('prisma_signatures').find().toArray();
    const before = await signatures();

    await holdIndexes('alwaysOn');
    const created = posts.createIndex({ slug: 1 }, { name: 'slug_1', unique: true });
    try {
      await vi.waitFor(
        async () => {
          const names = (await posts.listIndexes().toArray()).map(({ name }) => name);
          expect(names).toContain('slug_1');
        },
        { timeout: timeouts.databaseOperation },
      );

      const refused = await runDbSign(journey.ctx);

      expect(refused.exitCode, refused.stdout).not.toBe(0);
      expect(refused.stderr).toContain(
        'mismatch: posts/index:slug_1. MongoDB is still creating this index',
      );
      expect(await signatures()).toEqual(before);
    } finally {
      await holdIndexes('off');
    }
    await created;

    const signed = await runDbSign(journey.ctx);

    expect(signed.exitCode, signed.stderr).toBe(0);
    expect(await signatures()).not.toEqual(before);
  });
});
