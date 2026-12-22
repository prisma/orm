/**
 * ltree against a real database: `db init` creates the extension, the ltree columns and the GiST index from the contract, a second plan is empty, each operation returns what PostgreSQL computes, and the GiST index serves the hierarchy queries the ORM sends.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ltree from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

type Database = Awaited<ReturnType<typeof createDevDatabase>>;

const categories = [
  { id: 1, name: 'Top', path: 'Top', movedFrom: null },
  { id: 2, name: 'Science', path: 'Top.Science', movedFrom: null },
  { id: 3, name: 'Astronomy', path: 'Top.Science.Astronomy', movedFrom: 'Top.Hobbies.Astronomy' },
  { id: 4, name: 'Cosmology', path: 'Top.Science.Astronomy.Cosmology', movedFrom: null },
  { id: 5, name: 'Hobbies', path: 'Top.Hobbies', movedFrom: null },
  { id: 6, name: 'Amateurs', path: 'Top.Hobbies.Amateurs_Astronomy', movedFrom: null },
];

/** Every `Index Name` anywhere in an EXPLAIN plan tree. */
function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}

const failureOf = (query: PromiseLike<unknown>) =>
  Promise.resolve(query).then(
    () => undefined,
    (error: unknown) => error,
  );

const pathIndex = expect.stringMatching(/^category_path_[0-9a-f]{8}$/);

describe('ltree against a database', {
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
    db = postgres({ contract, url: database.connectionString, extensions: [ltree] });
    await db.orm.public.Category.createAndCount(categories);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('creates the extension, the ltree columns and the GiST index, verifies clean, and plans nothing more', async () => {
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const catalog = await withClient(database.connectionString, async (client) => ({
      columns: (
        await client.query<{ column_name: string; udt_name: string }>(
          "SELECT column_name, udt_name FROM information_schema.columns WHERE table_name = 'category' ORDER BY ordinal_position",
        )
      ).rows,
      indexes: (
        await client.query<{ indexdef: string }>(
          "SELECT indexdef FROM pg_indexes WHERE tablename = 'category' AND indexname <> 'category_pkey'",
        )
      ).rows,
    }));
    const update = await control.planUpdate(contract);
    const verified = await control.verify(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      columns: catalog.columns,
      indexes: catalog.indexes.map((row) => row.indexdef),
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({
      columns: [
        { column_name: 'id', udt_name: 'int4' },
        { column_name: 'name', udt_name: 'text' },
        { column_name: 'path', udt_name: 'ltree' },
        { column_name: 'movedFrom', udt_name: 'ltree' },
      ],
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX category_path_[0-9a-f]{8} ON public\.category USING gist \(path\)$/,
        ),
      ],
      secondPlan: [],
      issues: [],
    });
  });

  it('reads each path back as the string written', async () => {
    const rows = await db.orm.public.Category.select('id', 'path', 'movedFrom')
      .orderBy((c) => c.id.asc())
      .all();

    expect(rows).toEqual(categories.map(({ id, path, movedFrom }) => ({ id, path, movedFrom })));
  });

  it('filters with each predicate in the ORM', async () => {
    const category = db.orm.public.Category;
    const ids = (query: ReturnType<typeof category.where>) =>
      query
        .select('id')
        .orderBy((c) => c.id.asc())
        .all();

    expect({
      descendants: await ids(category.where((c) => c.path.isDescendantOf('Top.Science'))),
      ancestors: await ids(category.where((c) => c.path.isAncestorOf('Top.Science.Astronomy'))),
      lquery: await ids(category.where((c) => c.path.matchesLquery('*.Astronomy.*'))),
      ltxtquery: await ids(
        category.where((c) => c.path.matchesLtxtquery('Astronomy & !Cosmology')),
      ),
      nullableColumn: await ids(category.where((c) => c.movedFrom.isDescendantOf('Top.Hobbies'))),
    }).toEqual({
      descendants: [{ id: 2 }, { id: 3 }, { id: 4 }],
      ancestors: [{ id: 1 }, { id: 2 }, { id: 3 }],
      lquery: [{ id: 3 }, { id: 4 }],
      ltxtquery: [{ id: 3 }],
      nullableColumn: [{ id: 3 }],
    });
  });

  it('computes each function as PostgreSQL does', async () => {
    const plan = db.sql.public.category
      .select('id')
      .select((f, fns) => ({
        level: fns.nlevel(f.path),
        tail: fns.subpath(f.path, 1),
        head: fns.subpath(f.path, 0, 2),
        last: fns.subpath(f.path, -1),
        middle: fns.subltree(f.path, 1, 2),
        common: fns.lca(f.path, 'Top.Science.Physics'),
        commonOfThree: fns.lca(f.path, 'Top.Science.Physics', 'Top.Science.Astronomy.Stars'),
      }))
      .where((f, fns) => fns.gte(fns.nlevel(f.path), 3))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();
    const expected = await withClient(database.connectionString, (client) =>
      client.query(
        `SELECT id,
           nlevel(path) AS level,
           subpath(path, 1)::text AS tail,
           subpath(path, 0, 2)::text AS head,
           subpath(path, -1)::text AS last,
           subltree(path, 1, 2)::text AS middle,
           lca(path, 'Top.Science.Physics')::text AS common,
           lca(path, 'Top.Science.Physics', 'Top.Science.Astronomy.Stars')::text AS "commonOfThree"
         FROM category WHERE nlevel(path) >= 3 ORDER BY id`,
      ),
    );

    expect(rows).toEqual(expected.rows);
    expect(rows).toEqual([
      {
        id: 3,
        level: 3,
        tail: 'Science.Astronomy',
        head: 'Top.Science',
        last: 'Astronomy',
        middle: 'Science',
        common: 'Top.Science',
        commonOfThree: 'Top.Science',
      },
      {
        id: 4,
        level: 4,
        tail: 'Science.Astronomy.Cosmology',
        head: 'Top.Science',
        last: 'Cosmology',
        middle: 'Science',
        common: 'Top.Science',
        commonOfThree: 'Top.Science',
      },
      {
        id: 6,
        level: 3,
        tail: 'Hobbies.Amateurs_Astronomy',
        head: 'Top.Hobbies',
        last: 'Amateurs_Astronomy',
        middle: 'Hobbies',
        common: 'Top',
        commonOfThree: 'Top',
      },
    ]);
  });

  it('gives a common ancestor that is never one of the paths themselves', async () => {
    const plan = db.sql.public.category
      .select('id')
      .select((f, fns) => ({ common: fns.lca(f.path, 'Top.Science.Astronomy') }))
      .where((f, fns) => fns.eq(f.id, 2))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ id: 2, common: 'Top' }]);
  });

  it('gives the empty path when the paths share no ancestor, and drops labels for a negative length', async () => {
    const plan = db.sql.public.category
      .select((f, fns) => ({
        otherTree: fns.lca(f.path, 'Other.Thing'),
        ofRoot: fns.lca(f.path, 'Top'),
        parent: fns.subpath(f.path, 0, -1),
      }))
      .where((f, fns) => fns.eq(f.id, 2))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ otherTree: '', ofRoot: '', parent: 'Top' }]);
  });

  it('gives null from lca when a path is null or empty', async () => {
    const plan = db.sql.public.category
      .select('id')
      .select((f, fns) => ({
        withNullable: fns.lca(f.path, f.movedFrom),
        withEmpty: fns.lca(f.path, ''),
      }))
      .where((f, fns) => fns.in(f.id, [2, 3]))
      .orderBy('id')
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      { id: 2, withNullable: null, withEmpty: null },
      { id: 3, withNullable: 'Top', withEmpty: null },
    ]);
  });

  it('fails when subpath or subltree starts past the last label or after its end, and not when a length runs past it', async () => {
    const past = { name: 'SqlQueryError', sqlState: '22023', message: 'invalid positions' };
    const category = db.sql.public.category;

    expect({
      subpath: await failureOf(
        db
          .query(
            category
              .select('v', (f, fns) => fns.subpath(f.path, 1))
              .where((f, fns) => fns.eq(f.path, 'Top'))
              .build(),
          )
          .toArray(),
      ),
      negative: await failureOf(
        db
          .query(
            category
              .select('v', (f, fns) => fns.subpath(f.path, -2))
              .where((f, fns) => fns.eq(f.path, 'Top'))
              .build(),
          )
          .toArray(),
      ),
      subltree: await failureOf(
        db
          .query(
            category
              .select('v', (f, fns) => fns.subltree(f.path, 1, 2))
              .where((f, fns) => fns.eq(f.path, 'Top'))
              .build(),
          )
          .toArray(),
      ),
      startAfterEnd: await failureOf(
        db
          .query(
            category
              .select('v', (f, fns) => fns.subltree(f.path, 2, 1))
              .where((f, fns) => fns.eq(f.path, 'Top.Science.Astronomy'))
              .build(),
          )
          .toArray(),
      ),
      longLength: await db
        .query(
          category
            .select('v', (f, fns) => fns.subpath(f.path, 0, 2))
            .where((f, fns) => fns.eq(f.path, 'Top'))
            .build(),
        )
        .toArray(),
    }).toEqual({
      subpath: expect.objectContaining(past),
      negative: expect.objectContaining(past),
      subltree: expect.objectContaining(past),
      startAfterEnd: expect.objectContaining(past),
      longLength: [{ v: 'Top' }],
    });
  });

  it('compares paths with eq, in and gt', async () => {
    const category = db.orm.public.Category;
    const ids = (query: ReturnType<typeof category.where>) =>
      query
        .select('id')
        .orderBy((c) => c.id.asc())
        .all();

    expect({
      eq: await ids(category.where((c) => c.path.eq('Top.Science'))),
      in: await ids(category.where((c) => c.path.in(['Top', 'Top.Hobbies']))),
      gt: await ids(category.where((c) => c.path.gt('Top.Science'))),
    }).toEqual({
      eq: [{ id: 2 }],
      in: [{ id: 1 }, { id: 5 }],
      gt: [{ id: 3 }, { id: 4 }],
    });
  });

  it('finds direct children, everything below, and the ancestors from the root down', async () => {
    const parent = 'Top.Science';
    const path = 'Top.Science.Astronomy';
    const children = await db.orm.public.Category.where((c) =>
      c.path.matchesLquery(`${parent}.*{1}`),
    )
      .orderBy((c) => c.path.asc())
      .all();
    const below = await db.orm.public.Category.where((c) => c.path.matchesLquery(`${parent}.*{1,}`))
      .orderBy((c) => c.path.asc())
      .all();
    const breadcrumb = await db.orm.public.Category.where((c) => c.path.isAncestorOf(path))
      .orderBy((c) => c.path.nlevel().asc())
      .all();

    const roots = await db.orm.public.Category.where((c) => c.path.nlevel().eq(1)).all();
    const rootBreadcrumb = await db.orm.public.Category.where((c) => c.path.isAncestorOf('Top'))
      .orderBy((c) => c.path.nlevel().asc())
      .all();

    const names = (rows: readonly { readonly name: string }[]) => rows.map((row) => row.name);
    expect({
      children: names(children),
      below: names(below),
      breadcrumb: names(breadcrumb),
      roots: names(roots),
      rootBreadcrumb: names(rootBreadcrumb),
    }).toEqual({
      children: ['Astronomy'],
      below: ['Astronomy', 'Cosmology'],
      breadcrumb: ['Top', 'Science', 'Astronomy'],
      roots: ['Top'],
      rootBreadcrumb: ['Top'],
    });
  });

  it('matches an lquery against the whole path, and an ltxtquery against any label', async () => {
    const category = db.orm.public.Category;
    const ids = (query: ReturnType<typeof category.where>) =>
      query
        .select('id')
        .orderBy((c) => c.id.asc())
        .all();

    expect({
      bare: await ids(category.where((c) => c.path.matchesLquery('Astro*'))),
      anywhere: await ids(category.where((c) => c.path.matchesLquery('*.Astro*.*'))),
      text: await ids(category.where((c) => c.path.matchesLtxtquery('Astro*'))),
    }).toEqual({
      bare: [],
      anywhere: [{ id: 3 }, { id: 4 }],
      text: [{ id: 3 }, { id: 4 }],
    });
  });

  it('fails a query whose pattern is not valid', async () => {
    const category = db.orm.public.Category;

    expect({
      lquery: await failureOf(category.where((c) => c.path.matchesLquery('*..*')).all()),
      ltxtquery: await failureOf(
        category.where((c) => c.path.matchesLtxtquery('Astronomy &')).all(),
      ),
    }).toEqual({
      lquery: expect.objectContaining({ name: 'SqlQueryError', sqlState: '42601' }),
      ltxtquery: expect.objectContaining({ name: 'SqlQueryError', sqlState: '42601' }),
    });
  });

  it('orders paths label by label, each parent before its children', async () => {
    const rows = await db.orm.public.Category.select('path')
      .orderBy((c) => c.path.asc())
      .all();

    expect(rows.map((row) => row.path)).toEqual([
      'Top',
      'Top.Hobbies',
      'Top.Hobbies.Amateurs_Astronomy',
      'Top.Science',
      'Top.Science.Astronomy',
      'Top.Science.Astronomy.Cosmology',
    ]);
  });

  it('refuses a value that is not a path when the query runs', async () => {
    const failure = await failureOf(
      db.orm.public.Category.createAndCount([
        { id: 7, name: 'Broken', path: 'Top..Science', movedFrom: null },
      ]),
    );

    expect(failure).toMatchObject({ name: 'SqlQueryError', sqlState: '42601' });
  });

  it('keeps the grouping of raw SQL given as either operand, and of a result used inside raw SQL', async () => {
    const plan = db.sql.public.category
      .select('id')
      .select((f, fns) => {
        const child = fns.raw`${f.path} || 'Child'`.returns('pg/ltree@1');
        const science = fns.raw`'Top'::ltree || 'Science'`.returns('pg/ltree@1');
        return {
          ancestor: fns.isAncestorOf(science, child),
          descendant: fns.isDescendantOf(child, science),
          lquery: fns.matchesLquery(child, '*.Astronomy.*'),
          ltxtquery: fns.matchesLtxtquery(child, 'Child & Science'),
          descendantText: fns.raw`${fns.isDescendantOf(f.path, 'Top.Science')}::text`.returns(
            'pg/text@1',
          ),
        };
      })
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();
    const expected = await withClient(database.connectionString, (client) =>
      client.query(
        `SELECT id,
           ('Top'::ltree || 'Science') @> (path || 'Child') AS ancestor,
           (path || 'Child') <@ ('Top'::ltree || 'Science') AS descendant,
           (path || 'Child') ~ '*.Astronomy.*' AS lquery,
           (path || 'Child') @ 'Child & Science' AS ltxtquery,
           (path <@ 'Top.Science')::text AS "descendantText"
         FROM category ORDER BY id`,
      ),
    );

    expect(rows).toEqual(expected.rows);
    expect(rows.map((row) => row.descendant)).toEqual([false, true, true, true, false, false]);
  });

  it('orders by depth in the ORM, through a method and through fns', async () => {
    const deepestFirst = await db.orm.public.Category.select('id')
      .orderBy([(c) => c.path.nlevel().desc(), (c) => c.id.asc()])
      .limit(3)
      .all();
    const shallow = await db.orm.public.Category.where((c, { fns }) =>
      fns.lte(fns.nlevel(c.path), 2),
    )
      .select('id')
      .orderBy((c) => c.id.asc())
      .all();

    expect({ deepestFirst, shallow }).toEqual({
      deepestFirst: [{ id: 4 }, { id: 3 }, { id: 6 }],
      shallow: [{ id: 1 }, { id: 2 }, { id: 5 }],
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

    it('uses the GiST index for each predicate', async () => {
      const where = db.orm.public.Category.select('id');

      expect({
        isDescendantOf: await explained(where.where((c) => c.path.isDescendantOf('Top.Science'))),
        isAncestorOf: await explained(
          where.where((c) => c.path.isAncestorOf('Top.Science.Astronomy')),
        ),
        matchesLquery: await explained(where.where((c) => c.path.matchesLquery('*.Astronomy.*'))),
        matchesLtxtquery: await explained(
          where.where((c) => c.path.matchesLtxtquery('Astronomy & !Cosmology')),
        ),
      }).toEqual({
        isDescendantOf: [pathIndex],
        isAncestorOf: [pathIndex],
        matchesLquery: [pathIndex],
        matchesLtxtquery: [pathIndex],
      });
    });
  });
});
