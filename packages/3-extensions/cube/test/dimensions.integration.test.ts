/**
 * What PostgreSQL does with values the README warns about: values with fewer dimensions than the box they are searched with, and `NaN`.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const search = `SELECT count(*) FILTER (WHERE cube_dim(position) < 2)::int4 AS short, count(*) FILTER (WHERE cube_dim(position) = 2)::int4 AS pairs FROM place WHERE position <@ '(5,5),(6,6)'`;

describe('cube values PostgreSQL treats unexpectedly', {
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
    await withClient(database.connectionString, async (client) => {
      await client.query(
        'INSERT INTO place (id, position) SELECT g, cube(ARRAY[(g % 100) / 10.0, (g / 100) / 5.0]::float8[]) FROM generate_series(0, 4999) g',
      );
      await client.query("INSERT INTO place (id, position) VALUES (5000, '()'), (5001, '(5)')");
      await client.query('ANALYZE place');
    });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function searched(settings: readonly string[]) {
    return withClient(database.connectionString, async (client) => {
      await client.query('BEGIN');
      try {
        for (const setting of settings) await client.query(`SET LOCAL ${setting} = off`);
        const plan = await client.query(`EXPLAIN (FORMAT JSON) ${search}`);
        const result = await client.query<{ short: number; pairs: number }>(search);
        return {
          usesIndex: JSON.stringify(plan.rows[0]).includes('place_position_'),
          ...result.rows[0],
        };
      } finally {
        await client.query('ROLLBACK');
      }
    });
  }

  it('finds values with fewer dimensions inside a box in a sequential scan, and not through the index', async () => {
    expect({
      sequential: await searched(['enable_indexscan', 'enable_indexonlyscan', 'enable_bitmapscan']),
      indexed: await searched(['enable_seqscan']),
    }).toEqual({
      sequential: { usesIndex: false, short: 2, pairs: 66 },
      indexed: { usesIndex: true, short: 0, pairs: 66 },
    });
  });

  it('holds NaN equal to any number', async () => {
    await db.orm.public.Place.createAndCount([{ id: 6000, position: [Number.NaN], area: null }]);

    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => ({ equal: fns.eq(f.position, [123456]) }))
      .where((f, fns) => fns.eq(f.id, 6000))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ id: 6000, equal: true }]);
  });
});
