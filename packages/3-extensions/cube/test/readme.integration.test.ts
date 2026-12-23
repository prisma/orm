/**
 * The README's queries, and its statements about a required cube column added to a table with rows and about `min` and `max`, run against a database.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('a required cube column added to a table with rows', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION cube');
      await client.query('CREATE TABLE place (id int4 PRIMARY KEY)');
      await client.query('INSERT INTO place VALUES (1)');
    });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('is refused, and the database does not change', async () => {
    const update = await control.applyUpdate(contract);

    if (update.ok) expect.unreachable('db update filled a required cube column');
    expect({ code: update.failure.code, meta: update.failure.meta }).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { databaseUnchanged: true },
    });
  });
});

describe('the cube README', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract, url: database.connectionString, extensions: [cube] });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('runs the nearest, within-a-box and coordinate queries', async () => {
    await db.orm.public.Place.createAndCount([
      { id: 2, position: [1, 1], area: { from: [0, 0], to: [2, 2] } },
      { id: 3, position: [5, 5], area: null },
    ]);

    const nearest = await db.orm.public.Place.orderBy((p) => p.position.cubeDistance([4, 4]).asc())
      .limit(2)
      .select('id')
      .all();
    const inBox = await db.orm.public.Place.where((p) =>
      p.position.cubeContainedIn({ from: [0.5, 0.5], to: [6, 6] }),
    )
      .select('id')
      .orderBy((p) => p.id.asc())
      .all();
    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => ({
        distance: fns.cubeDistance(f.position, [1, 1]),
        dimensions: fns.cubeDim(f.position),
        x: fns.cubeLlCoord(f.position, 1),
      }))
      .where((f, fns) => fns.eq(f.id, 3))
      .build();

    const nearestPlan = db.sql.public.place
      .select('id')
      .select('distance', (f, fns) => fns.cubeDistance(f.position, [4, 4]))
      .orderBy((f, fns) => fns.cubeDistance(f.position, [4, 4]), { direction: 'asc' })
      .limit(10)
      .build();

    expect(await db.query(nearestPlan).toArray()).toEqual([
      { id: 3, distance: Math.sqrt(2) },
      { id: 2, distance: Math.sqrt(18) },
    ]);
    const byArea = db.orm.public.Place.orderBy((p) => p.area.cubeDistance([0, 0]).asc()).select(
      'id',
    );
    const withoutNull = db.sql.public.place
      .select('id')
      .where((f, fns) => fns.ne(f.area, null))
      .build();
    const ormWithoutNull = db.orm.public.Place.where((p) => p.area.isNotNull()).select('id');
    expect({
      byArea: await byArea.all(),
      withoutNull: await db.query(withoutNull).toArray(),
      ormWithoutNull: await ormWithoutNull.all(),
    }).toEqual({
      byArea: [{ id: 2 }, { id: 3 }],
      withoutNull: [{ id: 2 }],
      ormWithoutNull: [{ id: 2 }],
    });

    expect({ nearest, inBox, rows: await db.query(plan).toArray() }).toEqual({
      nearest: [{ id: 3 }, { id: 2 }],
      inBox: [{ id: 2 }, { id: 3 }],
      rows: [{ id: 3, distance: Math.hypot(4, 4), dimensions: 2, x: 5 }],
    });
  });

  it.each(['min', 'max'])('has no %s', async (aggregate) => {
    await expect(
      withClient(database.connectionString, (client) =>
        client.query(`SELECT ${aggregate}(position) FROM place`),
      ),
    ).rejects.toMatchObject({ code: '42883' });
  });
});
