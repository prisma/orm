/**
 * fuzzystrmatch against a real database: `db init` creates the extension, a second plan is empty, each operation returns what PostgreSQL computes, and the ORM filters and orders with them.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const people = [
  { id: 1, name: 'Smith', nickname: 'Smitty' },
  { id: 2, name: 'Smyth', nickname: null },
  { id: 3, name: 'Schmidt', nickname: 'Schmid' },
  { id: 4, name: 'Johnson', nickname: 'Jon' },
];

describe('fuzzystrmatch against a database', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let init: Awaited<ReturnType<typeof control.dbInit>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    init = await control.dbInit(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [fuzzystrmatch] });
    await db.orm.public.Person.createAndCount(people);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('creates the extension, verifies clean, and plans nothing more', async () => {
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const update = await control.planUpdate(contract);
    const verified = await control.verify(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({ secondPlan: [], issues: [] });
  });

  it('computes each operation as PostgreSQL does', async () => {
    const plan = db.sql.public.person
      .select('id')
      .select((f, fns) => ({
        levenshtein: fns.fuzzyLevenshtein(f.name, 'Smith'),
        levenshteinLessEqual: fns.fuzzyLevenshteinLessEqual(f.name, 'Smith', 2),
        soundex: fns.fuzzySoundex(f.name),
        difference: fns.fuzzyDifference(f.name, 'Smith'),
        metaphone: fns.fuzzyMetaphone(f.name, 4),
        dmetaphone: fns.fuzzyDmetaphone(f.name),
        dmetaphoneAlt: fns.fuzzyDmetaphoneAlt(f.name),
      }))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();
    const expected = await withClient(database.connectionString, (client) =>
      client.query(
        `SELECT id,
           levenshtein(name, 'Smith') AS levenshtein,
           levenshtein_less_equal(name, 'Smith', 2) AS "levenshteinLessEqual",
           soundex(name) AS soundex,
           difference(name, 'Smith') AS difference,
           metaphone(name, 4) AS metaphone,
           dmetaphone(name) AS dmetaphone,
           dmetaphone_alt(name) AS "dmetaphoneAlt"
         FROM person ORDER BY id`,
      ),
    );

    expect(rows).toEqual(expected.rows);
    expect(rows[2]).toEqual({
      id: 3,
      levenshtein: 4,
      levenshteinLessEqual: 3,
      soundex: 'S530',
      difference: 4,
      metaphone: 'SKMT',
      dmetaphone: 'XMT',
      dmetaphoneAlt: 'SMT',
    });
  });

  it('refuses a text longer than 255 characters', async () => {
    const failure = await db.orm.public.Person.where((p) =>
      p.name.fuzzyLevenshtein('a'.repeat(256)).lte(1),
    )
      .all()
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toMatchObject({
      name: 'SqlQueryError',
      message: expect.stringContaining('maximum length of 255 characters'),
    });
  });

  it('filters and orders with the operations in the ORM', async () => {
    const ids = (query: ReturnType<typeof db.orm.public.Person.where>) =>
      query
        .select('id')
        .orderBy((p) => p.id.asc())
        .all();

    expect({
      levenshtein: await ids(
        db.orm.public.Person.where((p) => p.name.fuzzyLevenshtein('Smith').lte(1)),
      ),
      soundex: await ids(
        db.orm.public.Person.where((p, { fns }) =>
          fns.eq(fns.fuzzySoundex(p.name), fns.fuzzySoundex('Smythe')),
        ),
      ),
      difference: await ids(
        db.orm.public.Person.where((p) => p.name.fuzzyDifference('Smith').eq(4)),
      ),
      dmetaphone: await ids(
        db.orm.public.Person.where((p, { fns }) =>
          fns.eq(fns.fuzzyDmetaphone(p.name), fns.fuzzyDmetaphone('Smithe')),
        ),
      ),
      nearest: await db.orm.public.Person.select('id')
        .orderBy([(p) => p.name.fuzzyLevenshtein('Smithson').asc(), (p) => p.id.asc()])
        .limit(2)
        .all(),
    }).toEqual({
      levenshtein: [{ id: 1 }, { id: 2 }],
      soundex: [{ id: 1 }, { id: 2 }, { id: 3 }],
      difference: [{ id: 1 }, { id: 2 }, { id: 3 }],
      dmetaphone: [{ id: 1 }, { id: 2 }],
      nearest: [{ id: 1 }, { id: 2 }],
    });
  });
});
