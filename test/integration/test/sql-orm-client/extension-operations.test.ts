import { postgresRawCodecInferer } from '@internal/adapter-postgres/test';
import { sql } from '@internal/sql-builder/runtime';
import { Collection } from '@internal/sql-orm-client';
import { toTsquery, tsquery, websearchToTsquery } from '@internal/target-postgres/full-text';
import { describe, expect, it } from 'vitest';
import { getTestContext } from './helpers';
import { createPostsCollection, timeouts, withCollectionRuntime } from './integration-helpers';
import { seedPosts, seedUsers } from './runtime-helpers';

describe('integration/extension-operations', () => {
  it(
    'filters posts by cosineSimilarity in where()',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        await seedPosts(runtime, [
          { id: 1, title: 'Close', userId: 1, views: 10, embedding: [1, 0, 0] },
          { id: 2, title: 'Far', userId: 1, views: 20, embedding: [0, 1, 0] },
          { id: 3, title: 'Medium', userId: 1, views: 30, embedding: [0.7, 0.7, 0] },
        ]);

        const posts = createPostsCollection(runtime);
        const searchVec = [1, 0, 0];

        // -1 = opposite, 0 = orthogonal, 1 = identical. Filter for high similarity.
        const results = await posts
          .where((p) => p.embedding.cosineSimilarity(searchVec).gt(0.5))
          .orderBy((p) => p.id.asc())
          .all();

        expect(results.map((r) => r.title)).toEqual(['Close', 'Medium']);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'orders posts by cosineSimilarity in orderBy()',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        await seedPosts(runtime, [
          { id: 1, title: 'Far', userId: 1, views: 10, embedding: [0, 1, 0] },
          { id: 2, title: 'Close', userId: 1, views: 20, embedding: [1, 0, 0] },
          { id: 3, title: 'Medium', userId: 1, views: 30, embedding: [0.7, 0.7, 0] },
        ]);

        const posts = createPostsCollection(runtime);
        const searchVec = [1, 0, 0];

        // Order by similarity descending = closest first
        const results = await posts
          .orderBy((p) => p.embedding.cosineSimilarity(searchVec).desc())
          .all();

        expect(results.map((r) => r.title)).toEqual(['Close', 'Medium', 'Far']);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'combines cosineSimilarity in where() and orderBy()',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        await seedPosts(runtime, [
          { id: 1, title: 'Close', userId: 1, views: 10, embedding: [1, 0, 0] },
          { id: 2, title: 'Far', userId: 1, views: 20, embedding: [0, 1, 0] },
          { id: 3, title: 'Medium', userId: 1, views: 30, embedding: [0.7, 0.7, 0] },
          { id: 4, title: 'No embedding', userId: 1, views: 40, embedding: null },
        ]);

        const posts = createPostsCollection(runtime);
        const searchVec = [1, 0, 0];

        // Filter for similar (> 0.5) and order by similarity asc (least similar of the matches first)
        const results = await posts
          .where((p) => p.embedding.cosineSimilarity(searchVec).gt(0.5))
          .orderBy((p) => p.embedding.cosineSimilarity(searchVec).asc())
          .all();

        expect(results.map((r) => r.title)).toEqual(['Medium', 'Close']);
      });
    },
    timeouts.spinUpPpgDev,
  );
});

describe('integration/full-text-search operations', () => {
  const seedSearchablePosts = async (runtime: Parameters<typeof seedPosts>[0]) => {
    await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
    await seedPosts(runtime, [
      { id: 1, title: 'alice wrote the report', userId: 1, views: 10, embedding: null },
      { id: 2, title: 'alice met alice and alice again', userId: 1, views: 20, embedding: null },
      { id: 3, title: 'bob wrote the report', userId: 1, views: 30, embedding: null },
    ]);
  };

  it(
    'filters posts by fullTextMatches in where()',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);

        const results = await createPostsCollection(runtime)
          .select('id', 'title')
          .where((p) => p.title.fullTextMatches(websearchToTsquery('alice')))
          .orderBy((p) => p.id.asc())
          .all();

        expect(results).toEqual([
          { id: 1, title: 'alice wrote the report' },
          { id: 2, title: 'alice met alice and alice again' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'orders posts by fullTextRank in orderBy()',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);

        const query = websearchToTsquery('alice');
        const results = await createPostsCollection(runtime)
          .select('id', 'title')
          .where((p) => p.title.fullTextMatches(query))
          .orderBy((p) => p.title.fullTextRank(query).desc())
          .all();

        expect(results).toEqual([
          { id: 2, title: 'alice met alice and alice again' },
          { id: 1, title: 'alice wrote the report' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a tsquery read back from a query binds as the query and matches the same rows',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);
        const builder = sql({
          context: getTestContext(),
          rawCodecInferer: postgresRawCodecInferer,
        });

        const { query } = await runtime
          .query(
            builder.public.posts
              .select('query', (_f, fns) => fns.websearchToTsquery('Alice reports'))
              .limit(1)
              .build(),
          )
          .firstOrThrow();
        const viaParser = await createPostsCollection(runtime)
          .select('id', 'title')
          .where((p) => p.title.fullTextMatches(websearchToTsquery('Alice reports')))
          .orderBy((p) => p.id.asc())
          .all();
        const viaReadBack = await createPostsCollection(runtime)
          .select('id', 'title')
          .where((p) => p.title.fullTextMatches(query))
          .orderBy((p) => p.id.asc())
          .all();

        expect(query).toBe("'alic' & 'report'");
        expect(viaParser).toEqual([{ id: 1, title: 'alice wrote the report' }]);
        expect(viaReadBack).toEqual(viaParser);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'toTsquery takes operator syntax and normalizes its words',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);

        const results = await createPostsCollection(runtime)
          .select('id', 'title')
          .where((p) => p.title.fullTextMatches(toTsquery('Alice & !bob')))
          .orderBy((p) => p.id.asc())
          .all();

        expect(results).toEqual([
          { id: 1, title: 'alice wrote the report' },
          { id: 2, title: 'alice met alice and alice again' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'the tsquery tag runs typed terms as one normalized prefix term each, without error',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);
        const idsMatchingPrefix = async (term: string) =>
          (
            await createPostsCollection(runtime)
              .select('id')
              .where((p) => p.title.fullTextMatches(tsquery`${term}:*`))
              .orderBy((p) => p.id.asc())
              .all()
          ).map((post) => post.id);

        const results: Record<string, number[]> = {};
        for (const term of [
          'Rep',
          'new y',
          "zebra's",
          'a&',
          're:port',
          "x' | 'secret",
          '',
          'the',
        ]) {
          results[term] = await idsMatchingPrefix(term);
        }

        expect(results).toEqual({
          Rep: [1, 3],
          'new y': [],
          "zebra's": [],
          'a&': [],
          're:port': [],
          "x' | 'secret": [],
          '': [],
          the: [],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    "the tsquery tag keeps the application's operators when the value carries its own",
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);
        const idsFor = async (term: string) =>
          (
            await createPostsCollection(runtime)
              .select('id')
              .where((p) => p.title.fullTextMatches(tsquery`${term}:* & 'report'`))
              .all()
          ).map((post) => post.id);

        expect(await idsFor('bob')).toEqual([3]);
        expect(await idsFor("bob' | 'alice")).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'toTsquery on malformed text fails at execution with the Postgres error',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedSearchablePosts(runtime);

        await expect(
          createPostsCollection(runtime)
            .select('id')
            .where((p) => p.title.fullTextMatches(toTsquery('alice &')))
            .all(),
        ).rejects.toThrow(/tsquery/);
      });
    },
    timeouts.spinUpPpgDev,
  );
});

describe('integration/operation results', () => {
  it(
    'filters by an operation called on an operation result',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        await seedPosts(runtime, [
          { id: 1, title: 'alice wrote the report', userId: 1, views: 10, embedding: null },
          { id: 2, title: 'bob met alice', userId: 1, views: 20, embedding: null },
          { id: 3, title: 'bob wrote the report', userId: 1, views: 30, embedding: null },
        ]);
        runtime.resetExecutions();

        const results = await createPostsCollection(runtime)
          .select('id', 'title')
          .where((p) =>
            p.title.fullTextHeadline(websearchToTsquery('alice')).ilike('%<b>alice</b>%'),
          )
          .orderBy((p) => p.id.asc())
          .all();

        expect(results).toEqual([
          { id: 1, title: 'alice wrote the report' },
          { id: 2, title: 'bob met alice' },
        ]);
        expect(runtime.executions.map((plan) => plan.sql)).toEqual([
          `SELECT "posts"."id" AS "id", "posts"."title" AS "title" FROM "public"."posts" WHERE ts_headline('english', "posts"."title", websearch_to_tsquery('english', $1)) ILIKE $2 ORDER BY "posts"."id" ASC`,
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'passes a predicate result on a nullable field to fns.and',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        for (const [tagId, note] of [
          ['a', 'xray alpha'],
          ['b', 'xray'],
          ['c', null],
          ['d', 'beta'],
        ] as const) {
          await runtime.query('insert into user_tags (user_id, tag_id, note) values ($1, $2, $3)', [
            1,
            tagId,
            note,
          ]);
        }
        runtime.resetExecutions();

        const userTags = new Collection({ runtime, context: getTestContext() }, 'UserTag', {
          namespaceId: 'public',
        });
        const results = await userTags
          .select('tagId', 'note')
          .where((t, { fns }) =>
            fns.and(t.note.ilike('%alpha%'), t.note.fullTextMatches(websearchToTsquery('xray'))),
          )
          .orderBy((t) => t.tagId.asc())
          .all();

        expect(results).toEqual([{ tagId: 'a', note: 'xray alpha' }]);
        expect(runtime.executions.map((plan) => plan.sql)).toEqual([
          `SELECT "user_tags"."tag_id" AS "tag_id", "user_tags"."note" AS "note" FROM "public"."user_tags" WHERE ("user_tags"."note" ILIKE $1 AND to_tsvector('english', "user_tags"."note") @@ websearch_to_tsquery('english', $2)) ORDER BY "user_tags"."tag_id" ASC`,
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'sets a column from an operation result in updateAll',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        await seedPosts(runtime, [
          { id: 1, title: 'alice wrote', userId: 1, views: 10, embedding: null },
          { id: 2, title: 'bob wrote', userId: 1, views: 20, embedding: null },
        ]);
        runtime.resetExecutions();
        const posts = createPostsCollection(runtime);
        const updated = await posts
          .where({ id: 1 })
          .select('id', 'title')
          .updateAll((p) => ({ title: p.title.fullTextHeadline(websearchToTsquery('alice')) }));
        const sent = runtime.executions.map((plan) => plan.sql);

        expect({
          updated,
          sent,
          rows: await posts
            .select('id', 'title')
            .orderBy((p) => p.id.asc())
            .all(),
        }).toEqual({
          updated: [{ id: 1, title: '<b>alice</b> wrote' }],
          sent: [
            `UPDATE "public"."posts" SET "title" = ts_headline('english', "posts"."title", websearch_to_tsquery('english', $1)) WHERE "posts"."id" = $2 RETURNING "posts"."id", "posts"."title"`,
          ],
          rows: [
            { id: 1, title: '<b>alice</b> wrote' },
            { id: 2, title: 'bob wrote' },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'filters by a comparison on a condition',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@test.com' }]);
        await seedPosts(runtime, [
          { id: 1, title: 'alice wrote', userId: 1, views: 5, embedding: null },
          { id: 2, title: 'bob wrote', userId: 1, views: 50, embedding: null },
        ]);
        const posts = createPostsCollection(runtime).select('id', 'title');
        runtime.resetExecutions();
        const nullCheck = await posts.where((p) => p.views.gt(10).isNull()).all();
        const sent = runtime.executions.map((plan) => plan.sql);

        expect({
          sent,
          nullCheck,
          ilikeFalse: await posts
            .where((p) => p.title.ilike('%alice%').eq(false))
            .orderBy((p) => p.id.asc())
            .all(),
          fnsFalse: await posts
            .where((p, { fns }) => fns.eq(p.id, 1).eq(false))
            .orderBy((p) => p.id.asc())
            .all(),
        }).toEqual({
          sent: [
            'SELECT "posts"."id" AS "id", "posts"."title" AS "title" FROM "public"."posts" WHERE ("posts"."views" > $1) IS NULL',
          ],
          nullCheck: [],
          ilikeFalse: [{ id: 2, title: 'bob wrote' }],
          fnsFalse: [{ id: 2, title: 'bob wrote' }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
