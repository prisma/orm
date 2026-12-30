/**
 * cube against a real database: `db init` creates the extension, the cube columns and the GiST index from the contract, a second plan is empty, values round-trip exactly, each operation returns what PostgreSQL computes, including on points with no dimensions and null columns, and the GiST index serves containment and ordering by distance.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatCube } from '../src/core/cube-text';
import type { Cube } from '../src/exports/codec-types';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

type Database = Awaited<ReturnType<typeof createDevDatabase>>;

const places: { id: number; position: Cube; area: Cube | null }[] = [
  { id: 1, position: [1, 1], area: { from: [0, 0], to: [2, 2] } },
  { id: 2, position: [4, 5], area: null },
  { id: 3, position: { from: [3, 3], to: [2, 2] }, area: [2, 2] },
  { id: 4, position: [], area: [] },
  { id: 5, position: [0.1, -0, 5e-324, 1.7976931348623157e308, 1e-7], area: null },
  { id: 6, position: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY], area: null },
];

/** Every `Index Name` anywhere in an EXPLAIN plan tree. */
function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}

describe('cube against a database', {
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
    db = postgres({ contract, url: database.connectionString, extensions: [cube] });
    await db.orm.public.Place.createAndCount(places);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('creates the extension, the cube columns and the GiST index, verifies clean, and plans nothing more', async () => {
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

  it('reads each point and box back exactly as written, flat and from JSON', async () => {
    const rows = await db.orm.public.Place.select('id', 'position', 'area')
      .orderBy((c) => c.id.asc())
      .all();

    expect(rows).toStrictEqual(places);
  });

  it('computes each operation as PostgreSQL does, on points, boxes, no dimensions and nulls', async () => {
    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => ({
        distance: fns.cubeDistance(f.area, [2, 2]),
        contains: fns.cubeContains(f.area, [1, 1]),
        containedIn: fns.cubeContainedIn(f.area, { from: [0, 0], to: [3, 3] }),
        overlaps: fns.cubeOverlaps(f.area, { from: [2, 2], to: [9, 9] }),
        dim: fns.cubeDim(f.area),
        low: fns.cubeLlCoord(f.area, 1),
        high: fns.cubeUrCoord(f.area, 1),
        pastTheEnd: fns.cubeLlCoord(f.area, 9),
      }))
      .where((f, fns) => fns.lte(f.id, 4))
      .orderBy('id')
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      {
        id: 1,
        distance: 0,
        contains: true,
        containedIn: true,
        overlaps: true,
        dim: 2,
        low: 0,
        high: 2,
        pastTheEnd: 0,
      },
      {
        id: 2,
        distance: null,
        contains: null,
        containedIn: null,
        overlaps: null,
        dim: null,
        low: null,
        high: null,
        pastTheEnd: null,
      },
      {
        id: 3,
        distance: 0,
        contains: false,
        containedIn: true,
        overlaps: true,
        dim: 2,
        low: 2,
        high: 2,
        pastTheEnd: 0,
      },
      {
        id: 4,
        distance: Math.hypot(2, 2),
        contains: false,
        containedIn: true,
        overlaps: false,
        dim: 0,
        low: 0,
        high: 0,
        pastTheEnd: 0,
      },
    ]);
  });

  it('gives null for a null argument, and takes a point with no dimensions as an argument', async () => {
    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => {
        const noCoordinate = fns.raw`NULL::int4`.returns({ codecId: 'pg/int4@1', nullable: true });
        return {
          distanceToNull: fns.cubeDistance(f.position, null),
          containsNull: fns.cubeContains(f.position, null),
          containedInNull: fns.cubeContainedIn(f.position, null),
          overlapsNull: fns.cubeOverlaps(f.position, null),
          lowNull: fns.cubeLlCoord(f.position, noCoordinate),
          highNull: fns.cubeUrCoord(f.position, noCoordinate),
          distanceToEmpty: fns.cubeDistance(f.position, []),
          containsEmpty: fns.cubeContains(f.position, []),
          containedInEmpty: fns.cubeContainedIn(f.position, []),
          overlapsEmpty: fns.cubeOverlaps(f.position, []),
          coordinateZero: fns.cubeLlCoord(f.position, 0),
          negativeCoordinate: fns.cubeUrCoord(f.position, -1),
        };
      })
      .where((f, fns) => fns.eq(f.id, 1))
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      {
        id: 1,
        distanceToNull: null,
        containsNull: null,
        containedInNull: null,
        overlapsNull: null,
        lowNull: null,
        highNull: null,
        distanceToEmpty: Math.hypot(1, 1),
        containsEmpty: true,
        containedInEmpty: false,
        overlapsEmpty: false,
        coordinateZero: 0,
        negativeCoordinate: 0,
      },
    ]);
  });

  it('gives a box its lower and upper coordinates whichever way its corners were written', async () => {
    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => ({
        low: fns.cubeLlCoord(f.position, 1),
        high: fns.cubeUrCoord(f.position, 1),
      }))
      .where((f, fns) => fns.eq(f.id, 3))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ id: 3, low: 2, high: 3 }]);
  });

  it('filters with equality and each predicate, and orders by distance, in the ORM', async () => {
    const place = db.orm.public.Place;
    const ids = (query: ReturnType<typeof place.where>) =>
      query
        .select('id')
        .orderBy((c) => c.id.asc())
        .all();

    expect({
      equal: await ids(place.where((c) => c.position.eq({ from: [3, 3], to: [2, 2] }))),
      cornersSwapped: await ids(place.where((c) => c.position.eq({ from: [2, 2], to: [3, 3] }))),
      in: await ids(
        place.where((c) =>
          c.position.in([
            [1, 1],
            [4, 5],
          ]),
        ),
      ),
      greater: await ids(
        place.where((c) => c.position.gt([1, 1])).where((c, { fns }) => fns.lte(c.id, 3)),
      ),
      contains: await ids(place.where((c) => c.area.cubeContains([1, 1]))),
      containedIn: await ids(
        place.where((c) => c.position.cubeContainedIn({ from: [0, 0], to: [4, 4] })),
      ),
      overlaps: await ids(place.where((c) => c.area.cubeOverlaps(c.position))),
      nearest: await place
        .select('id')
        .where((c, { fns }) => fns.lte(c.id, 3))
        .orderBy((c) => c.position.cubeDistance([4, 4]).asc())
        .all(),
    }).toEqual({
      equal: [{ id: 3 }],
      cornersSwapped: [{ id: 3 }],
      in: [{ id: 1 }, { id: 2 }],
      greater: [{ id: 2 }, { id: 3 }],
      contains: [{ id: 1 }],
      containedIn: [{ id: 1 }, { id: 3 }, { id: 4 }],
      overlaps: [{ id: 1 }, { id: 3 }, { id: 4 }],
      nearest: [{ id: 2 }, { id: 3 }, { id: 1 }],
    });
  });

  it('refuses a box whose corners have different numbers of dimensions when the query runs', async () => {
    await expect(
      db.orm.public.Place.where((c) => c.position.cubeOverlaps({ from: [1], to: [1, 2] })).all(),
    ).rejects.toMatchObject({ name: 'SqlQueryError', sqlState: '22P02' });
  });

  it('keeps a value with more dimensions than the box outside it, unless the extra ones are 0', async () => {
    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => ({
        extraOne: fns.cubeContainedIn(f.position, { from: [0], to: [2] }),
        extraZero: fns.cubeContainedIn(fns.raw`'(1, 0)'::cube`.returns('pg/cube@1'), {
          from: [0],
          to: [2],
        }),
      }))
      .where((f, fns) => fns.eq(f.id, 1))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ id: 1, extraOne: false, extraZero: true }]);
  });

  it('keeps the grouping of raw SQL given as either operand, and of a result used inside raw SQL', async () => {
    const plan = db.sql.public.place
      .select('id')
      .select((f, fns) => {
        const subquery = fns.raw`SELECT ${f.position}`.returns('pg/cube@1');
        return {
          distance: fns.cubeDistance(subquery, subquery),
          contains: fns.cubeContains(subquery, subquery),
          containedIn: fns.cubeContainedIn(subquery, subquery),
          overlaps: fns.cubeOverlaps(subquery, subquery),
          text: fns.raw`${fns.cubeContains(f.position, [1, 1])}::text`.returns('pg/text@1'),
        };
      })
      .where((f, fns) => fns.eq(f.id, 1))
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      { id: 1, distance: 0, contains: true, containedIn: true, overlaps: true, text: 'true' },
    ]);
  });

  describe('with sequential scans disabled', () => {
    async function explainedIndexes(rendered: { sql: string; params: readonly unknown[] }) {
      return withClient(database.connectionString, async (client) => {
        await client.query('BEGIN');
        try {
          await client.query('SET LOCAL enable_seqscan = off');
          const result = await client.query(
            `EXPLAIN (FORMAT JSON) ${rendered.sql}`,
            rendered.params.map((param) => formatCube(param as Cube)),
          );
          return indexNames(result.rows[0]['QUERY PLAN']);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    }

    const positionIndex = expect.stringMatching(/^place_position_[0-9a-f]{8}$/);

    it('uses the GiST index for cubeContains and for ordering by distance', async () => {
      const select = db.orm.public.Place.select('id');
      const contains = select.where((c) => c.position.cubeContains([1, 1]));
      const nearest = select.orderBy((c) => c.position.cubeDistance([0, 0]).asc()).limit(2);

      const containedIn = select.where((c) => c.position.cubeContainedIn([1, 1]));
      const overlaps = select.where((c) => c.position.cubeOverlaps([1, 1]));
      const equal = select.where((c) => c.position.eq([1, 1]));
      const explained = (query: {
        prepared: { all(): { plan: Parameters<typeof db.toSql>[0] } };
      }) => explainedIndexes(db.toSql(query.prepared.all().plan));

      expect({
        contains: await explained(contains),
        containedIn: await explained(containedIn),
        overlaps: await explained(overlaps),
        equal: await explained(equal),
        nearest: await explained(nearest),
      }).toEqual({
        contains: [positionIndex],
        containedIn: [positionIndex],
        overlaps: [positionIndex],
        equal: [positionIndex],
        nearest: [positionIndex],
      });
    });
  });
});
