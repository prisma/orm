/**
 * unaccent against a real database: `db init` creates the extension, a second plan is empty, `unaccent` returns what PostgreSQL computes, and `ilike` over `unaccent` on both sides matches without regard to accents or case.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import unaccent from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const people = [
  { id: 1, name: 'José Álvarez', nickname: 'Pepé' },
  { id: 2, name: 'Zoë Saldaña', nickname: null },
  { id: 3, name: 'Jose Smith', nickname: 'Joe' },
  { id: 4, name: 'Chloé Dubois', nickname: 'Clo' },
];

describe('unaccent against a database', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let init: Awaited<ReturnType<typeof control.dbInit>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    init = await control.dbInit(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [unaccent] });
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

  it('computes unaccent as PostgreSQL does', async () => {
    const plan = db.sql.public.person
      .select('id')
      .select((f, fns) => ({ name: fns.unaccent(f.name), nickname: fns.unaccent(f.nickname) }))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();
    const expected = await withClient(database.connectionString, (client) =>
      client.query(
        'SELECT id, unaccent(name) AS name, unaccent(nickname) AS nickname FROM person ORDER BY id',
      ),
    );

    expect(rows).toEqual(expected.rows);
    expect(rows).toEqual([
      { id: 1, name: 'Jose Alvarez', nickname: 'Pepe' },
      { id: 2, name: 'Zoe Saldana', nickname: null },
      { id: 3, name: 'Jose Smith', nickname: 'Joe' },
      { id: 4, name: 'Chloe Dubois', nickname: 'Clo' },
    ]);
  });

  it('matches without regard to accents or case in the ORM, with ilike over unaccent', async () => {
    const matching = (pattern: string) =>
      db.orm.public.Person.where((p, { fns }) =>
        fns.ilike(fns.unaccent(p.name), fns.unaccent(pattern)),
      )
        .select('id')
        .orderBy((p) => p.id.asc())
        .all();

    expect({
      plain: await matching('%jose%'),
      accented: await matching('%JOSÉ%'),
      zoe: await matching('zoe%'),
    }).toEqual({
      plain: [{ id: 1 }, { id: 3 }],
      accented: [{ id: 1 }, { id: 3 }],
      zoe: [{ id: 2 }],
    });
  });

  it('matches in the SQL query builder, with ilike over unaccent', async () => {
    const plan = db.sql.public.person
      .select('id')
      .where((f, fns) => fns.ilike(fns.unaccent(f.name), fns.unaccent('%chloé%')))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ id: 4 }]);
  });

  it('compares and orders the unaccented text with the methods of its result', async () => {
    const rows = await db.orm.public.Person.where((p) => p.name.unaccent().like('Jose %'))
      .select('id')
      .orderBy((p) => p.nickname.unaccent().asc())
      .all();

    expect(rows).toEqual([{ id: 3 }, { id: 1 }]);
  });
});
