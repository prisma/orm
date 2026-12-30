/**
 * An index for accent-insensitive search. PostgreSQL refuses `unaccent` in an index because it is not immutable, so the README creates an immutable wrapper function in raw SQL and declares a trigram index on the wrapper in the contract. A query uses the index only when it calls the wrapper, which the ORM does through `fns.raw`.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import unaccent from '../src/exports/runtime';
import { personContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const withoutIndex = personContract({ extension: true, trigram: true });
const withIndex = personContract({ extension: true, trigram: true, unaccentIndex: true });

const wrapperFunction = `CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  RETURN unaccent('unaccent'::regdictionary, $1)`;

const unaccentIndex = expect.stringMatching(/^person_name_unaccent_[0-9a-f]{8}$/);

function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('an index on unaccented text', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let db: ReturnType<typeof postgres<typeof withIndex>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(withoutIndex);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract: withIndex, url: database.connectionString, extensions: [unaccent] });
    await db.orm.public.Person.createAndCount([
      { id: 1, name: 'José Álvarez', nickname: null },
      { id: 2, name: 'Zoë Saldaña', nickname: null },
    ]);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('cannot index unaccent itself, because it is not immutable', async () => {
    const failure = await withClient(database.connectionString, (client) =>
      failureOf(client.query('CREATE INDEX person_name_plain ON person (unaccent(name))')),
    );

    expect(failure).toMatchObject({
      code: '42P17',
      message: 'functions in index expression must be marked IMMUTABLE',
    });
  });

  it('creates the index on the wrapper once the function exists, and plans nothing more', async () => {
    await withClient(database.connectionString, (client) => client.query(wrapperFunction));
    const applied = await control.applyUpdate(withIndex);
    if (!applied.ok) expect.unreachable(JSON.stringify(applied.failure, null, 2));
    const indexes = await withClient(database.connectionString, (client) =>
      client.query<{ indexdef: string }>(
        "SELECT indexdef FROM pg_indexes WHERE indexname LIKE 'person_name_unaccent%'",
      ),
    );
    const update = await control.planUpdate(withIndex);
    const verified = await control.verify(withIndex);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      indexes: indexes.rows.map((row) => row.indexdef),
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX person_name_unaccent_[0-9a-f]{8} ON public\.person USING gin \(immutable_unaccent\(name\) gin_trgm_ops\)$/,
        ),
      ],
      secondPlan: [],
      issues: [],
    });
  });

  it('finds unaccent and its dictionary through the wrapper when the search path does not', async () => {
    const result = await withClient(database.connectionString, async (client) => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL search_path = pg_catalog');
        return await client.query("SELECT public.immutable_unaccent('Chloé') AS plain");
      } finally {
        await client.query('ROLLBACK');
      }
    });

    expect(result.rows).toEqual([{ plain: 'Chloe' }]);
  });

  it('serves ilike over the wrapper, and not over unaccent', async () => {
    const byWrapper = db.orm.public.Person.select('id').where((p, { fns }) =>
      fns.ilike(
        fns.raw`immutable_unaccent(${p.name})`.returns('pg/text@1'),
        fns.unaccent('%jose%'),
      ),
    );
    const byUnaccent = db.orm.public.Person.select('id').where((p, { fns }) =>
      fns.ilike(fns.unaccent(p.name), fns.unaccent('%jose%')),
    );
    const explained = (rendered: { sql: string; params: readonly unknown[] }) =>
      withClient(database.connectionString, async (client) => {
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

    expect({
      rows: await byWrapper.all(),
      wrapper: await explained(db.toSql(byWrapper.prepared.all().plan)),
      unaccent: await explained(db.toSql(byUnaccent.prepared.all().plan)),
    }).toEqual({ rows: [{ id: 1 }], wrapper: [unaccentIndex], unaccent: [] });
  });

  it('drops an index made by hand at the next db update, because the contract does not declare it', async () => {
    await withClient(database.connectionString, (client) =>
      client.query(
        'CREATE INDEX person_nickname_unaccent ON person USING gin (immutable_unaccent(nickname) gin_trgm_ops)',
      ),
    );
    const update = await control.planUpdate(withIndex);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations).toEqual([
      expect.objectContaining({ id: 'dropIndex.person.person_nickname_unaccent' }),
    ]);
  });
});

describe('the index on the wrapper without the wrapper function', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('fails to create, and the apply rolls back', async () => {
    const init = await control.dbInit(withIndex);
    const tables = await withClient(database.connectionString, (client) =>
      client.query("SELECT 1 FROM pg_tables WHERE tablename = 'person'"),
    );
    if (init.ok) expect.unreachable('db init created an index on a function that does not exist');

    expect({
      why: init.failure.why,
      sqlState: init.failure.meta?.['sqlState'],
      databaseUnchanged: init.failure.meta?.['databaseUnchanged'],
      tables: tables.rows,
    }).toEqual({
      why: expect.stringContaining('function immutable_unaccent(text) does not exist'),
      sqlState: '42883',
      databaseUnchanged: true,
      tables: [],
    });
  });
});

describe('a new database, with the extension and the wrapper created by hand first', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('cannot create the wrapper before the extension exists', async () => {
    const failure = await withClient(database.connectionString, (client) =>
      failureOf(client.query(wrapperFunction)),
    );

    expect(failure).toMatchObject({
      code: '42704',
      message: 'text search dictionary "unaccent" does not exist',
    });
  });

  it('db init creates the index, verifies clean, and plans nothing more', async () => {
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION IF NOT EXISTS unaccent');
      await client.query(wrapperFunction);
    });
    const init = await control.dbInit(withIndex);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const indexes = await withClient(database.connectionString, (client) =>
      client.query<{ indexname: string }>(
        "SELECT indexname FROM pg_indexes WHERE indexname LIKE 'person_name_unaccent%'",
      ),
    );
    const update = await control.planUpdate(withIndex);
    const verified = await control.verify(withIndex);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      indexes: indexes.rows.map((row) => row.indexname),
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({ indexes: [unaccentIndex], secondPlan: [], issues: [] });
  });
});
