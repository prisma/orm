/**
 * pg_trgm against a real database: `db init` creates the extension and both trigram indexes from the contract, a second plan is empty, each operation returns what PostgreSQL computes, and the GIN and GiST indexes serve the queries the ORM sends.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pgTrgm from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

type Database = Awaited<ReturnType<typeof createDevDatabase>>;

const posts = [
  { id: 1, title: 'PostgreSQL full text search', body: 'trigram indexes speed up fuzzy search' },
  { id: 2, title: 'Prisma release notes', body: null },
  { id: 3, title: 'A guide to Postgres extensions', body: 'word similarity in postgres' },
  { id: 4, title: 'Tomato soup recipe', body: 'tomatoes, onions and basil' },
];

/** Every `Index Name` anywhere in an EXPLAIN plan tree. */
function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}

const titleIndex = expect.stringMatching(/^post_title_trgm_[0-9a-f]{8}$/);
const bodyIndex = expect.stringMatching(/^post_body_trgm_[0-9a-f]{8}$/);

describe('pg_trgm against a database', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Database;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let init: Awaited<ReturnType<typeof control.dbInit>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    init = await control.dbInit(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [pgTrgm] });
    await db.orm.public.Post.createAndCount(posts);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('creates the extension and both trigram indexes, verifies clean, and plans nothing more', async () => {
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const indexes = await withClient(database.connectionString, (client) =>
      client.query<{ indexname: string; indexdef: string }>(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'post' AND indexname LIKE 'post_%_trgm%' ORDER BY indexname",
      ),
    );
    const update = await control.planUpdate(contract);
    const verified = await control.verify(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      indexes: indexes.rows.map((row) => row.indexdef),
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX post_body_trgm_[0-9a-f]{8} ON public\.post USING gist \(body gist_trgm_ops\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX post_title_trgm_[0-9a-f]{8} ON public\.post USING gin \(title gin_trgm_ops\)$/,
        ),
      ],
      secondPlan: [],
      issues: [],
    });
  });

  it('computes each measure as PostgreSQL does', async () => {
    const plan = db.sql.public.post
      .select('id')
      .select((f, fns) => ({
        similarity: fns.trgmSimilarity(f.title, 'postgres'),
        wordSimilarity: fns.trgmWordSimilarity(f.title, 'postgres'),
        strictWordSimilarity: fns.trgmStrictWordSimilarity(f.title, 'postgres'),
        distance: fns.trgmDistance(f.title, 'postgres'),
        wordDistance: fns.trgmWordDistance(f.title, 'postgres'),
        strictWordDistance: fns.trgmStrictWordDistance(f.title, 'postgres'),
      }))
      .orderBy('id')
      .build();
    const rows = await db.runtime().query(plan).toArray();
    const expected = await withClient(database.connectionString, (client) =>
      client.query(
        `SELECT id,
           similarity(title, 'postgres') AS similarity,
           word_similarity('postgres', title) AS "wordSimilarity",
           strict_word_similarity('postgres', title) AS "strictWordSimilarity",
           title <-> 'postgres' AS distance,
           'postgres' <<-> title AS "wordDistance",
           'postgres' <<<-> title AS "strictWordDistance"
         FROM post ORDER BY id`,
      ),
    );

    expect(rows).toEqual(expected.rows);
    expect(rows.map((row) => typeof row.similarity)).toEqual([
      'number',
      'number',
      'number',
      'number',
    ]);
  });

  it('filters with each predicate in the ORM', async () => {
    const titles = (query: ReturnType<typeof db.orm.public.Post.where>) =>
      query
        .select('id')
        .orderBy((p) => p.id.asc())
        .all();

    expect({
      similar: await titles(db.orm.public.Post.where((p) => p.title.trgmSimilar('Tomato soup'))),
      wordSimilar: await titles(
        db.orm.public.Post.where((p) => p.title.trgmWordSimilar('postgress')),
      ),
      strictWordSimilar: await titles(
        db.orm.public.Post.where((p) => p.title.trgmStrictWordSimilar('postgress')),
      ),
    }).toEqual({
      similar: [{ id: 4 }],
      wordSimilar: [{ id: 1 }, { id: 3 }],
      strictWordSimilar: [{ id: 1 }, { id: 3 }],
    });
  });

  it('keeps the grouping of raw SQL given as either operand, and of a result used inside raw SQL', async () => {
    const plan = db.sql.public.post
      .select('id')
      .select((f, fns) => {
        const field = fns.raw`${f.title} || ' guide'`.returns('pg/text@1');
        const text = fns.raw`'post' || 'gres'`.returns('pg/text@1');
        return {
          similar: fns.trgmSimilar(field, text),
          wordSimilar: fns.trgmWordSimilar(field, text),
          strictWordSimilar: fns.trgmStrictWordSimilar(field, text),
          distance: fns.trgmDistance(field, text),
          wordDistance: fns.trgmWordDistance(field, text),
          strictWordDistance: fns.trgmStrictWordDistance(field, text),
          similarText: fns.raw`${fns.trgmSimilar(f.title, 'postgres')}::text`.returns('pg/text@1'),
          doubled: fns.raw`${fns.trgmDistance(f.title, 'postgres')} * 2`.returns('pg/float8@1'),
        };
      })
      .orderBy('id')
      .build();
    const rows = await db.runtime().query(plan).toArray();
    const expected = await withClient(database.connectionString, (client) =>
      client.query(
        `SELECT id,
           (title || ' guide') % 'postgres' AS similar,
           'postgres' <% (title || ' guide') AS "wordSimilar",
           'postgres' <<% (title || ' guide') AS "strictWordSimilar",
           (title || ' guide') <-> 'postgres' AS distance,
           'postgres' <<-> (title || ' guide') AS "wordDistance",
           'postgres' <<<-> (title || ' guide') AS "strictWordDistance",
           (title % 'postgres')::text AS "similarText",
           (title <-> 'postgres') * 2 AS doubled
         FROM post ORDER BY id`,
      ),
    );

    expect(rows).toEqual(expected.rows);
  });

  it('orders by distance in the ORM, nearest first, through fns', async () => {
    const nearest = await db.orm.public.Post.select('id')
      .orderBy((p, { fns }) => fns.trgmDistance(p.title, 'Postgres extension guide').asc())
      .limit(2)
      .all();

    expect(nearest).toEqual([{ id: 3 }, { id: 1 }]);
  });

  it('uses a similarity threshold set for one transaction', async () => {
    const similarTo = (q: Pick<typeof db, 'orm'>) =>
      q.orm.public.Post.where((p) => p.title.trgmSimilar('Postgres guide'))
        .select('id')
        .orderBy((p) => p.id.asc())
        .all();

    const lowered = await db.transaction(async (tx) => {
      await tx.execute(
        tx.raw.sql`SELECT set_config('pg_trgm.similarity_threshold', ${'0.1'}, true)`
          .affectedCount()
          .build(),
      );
      return similarTo(tx);
    });

    expect({ lowered, outside: await similarTo(db) }).toEqual({
      lowered: [{ id: 1 }, { id: 3 }],
      outside: [{ id: 3 }],
    });
  });

  describe('with sequential scans disabled', () => {
    async function explainedIndexes(rendered: { sql: string; params: readonly unknown[] }) {
      return withClient(database.connectionString, async (client) => {
        await client.query('BEGIN');
        try {
          await client.query('SET LOCAL enable_seqscan = off');
          const result = await client.query(`EXPLAIN (FORMAT JSON) ${rendered.sql}`, [
            ...rendered.params,
          ]);
          return indexNames(result.rows[0]['QUERY PLAN']);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    }

    const explained = (query: { prepared: { all(): { plan: Parameters<typeof db.toSql>[0] } } }) =>
      explainedIndexes(db.toSql(query.prepared.all().plan));

    it('uses the GIN index for ilike and for each predicate', async () => {
      const where = db.orm.public.Post.select('id');

      expect({
        ilike: await explained(where.where((p) => p.title.ilike('%gres%'))),
        similar: await explained(where.where((p) => p.title.trgmSimilar('postgres'))),
        wordSimilar: await explained(where.where((p) => p.title.trgmWordSimilar('postgres'))),
        strictWordSimilar: await explained(
          where.where((p) => p.title.trgmStrictWordSimilar('postgres')),
        ),
      }).toEqual({
        ilike: [titleIndex],
        similar: [titleIndex],
        wordSimilar: [titleIndex],
        strictWordSimilar: [titleIndex],
      });
    });

    it('uses the GiST index for ilike and trgmSimilar', async () => {
      const where = db.orm.public.Post.select('id');

      expect({
        ilike: await explained(where.where((p) => p.body.ilike('%fuzz%'))),
        similar: await explained(where.where((p) => p.body.trgmSimilar('fuzzy search'))),
      }).toEqual({ ilike: [bodyIndex], similar: [bodyIndex] });
    });

    it('uses the GiST index to order by trgmDistance', async () => {
      const nearest = db.orm.public.Post.select('id')
        .orderBy((p) => p.body.trgmDistance('fuzzy search').asc())
        .limit(1);

      expect(await explained(nearest)).toEqual([bodyIndex]);
    });
  });
});
