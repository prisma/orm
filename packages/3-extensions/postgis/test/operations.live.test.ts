/**
 * The PostGIS operations, run against a PostGIS server through the SQL query builder and the ORM client.
 */

import { defineContract, postgres15, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Geometry } from '../src/core/geojson';
import { geometry } from '../src/exports/column-types';
import { point, polygon } from '../src/exports/geojson';
import postgis from '../src/exports/pack';
import postgisRuntime from '../src/exports/runtime';
import {
  createPostgisDatabase,
  type PostgisTestDatabase,
  postgisServerUrl,
  requirePostgisServer,
} from './postgis-server';

const contract = defineContract(
  { requiredCapabilities: [...postgres15, ...postgresDriver], extensions: { postgis } },
  ({ field, model, type }) => ({
    models: {
      Place: model('Place', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          location: field.column(geometry({ srid: 4326 })),
        },
      }).sql({ table: 'place' }),
      Area: model('Area', {
        fields: {
          id: field.column(type.Int()).id(),
          boundary: field.column(geometry({ srid: 4326 })),
        },
      }).sql({ table: 'area' }),
    },
  }),
);

const origin = point(0, 0, 4326);
const square = polygon(
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ],
  4326,
);
const diagonal: Geometry = {
  type: 'LineString',
  coordinates: [
    [0, 10],
    [10, 0],
  ],
  srid: 4326,
};

const places = [
  { id: 1, name: 'corner', location: origin },
  { id: 2, name: 'inside', location: point(3, 4, 4326) },
  { id: 3, name: 'outside', location: point(20, 20, 4326) },
];

requirePostgisServer();

describe.runIf(postgisServerUrl)('PostGIS operations against a PostGIS server', () => {
  let database: PostgisTestDatabase;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createPostgisDatabase(postgisServerUrl!);
    await withClient(database.url, async (client) => {
      await client.query(
        'CREATE TABLE place (id int4 PRIMARY KEY, name text NOT NULL, location geometry(Geometry,4326) NOT NULL)',
      );
      await client.query(
        'CREATE TABLE area (id int4 PRIMARY KEY, boundary geometry(Geometry,4326) NOT NULL)',
      );
    });
    db = postgres({
      contract,
      extensions: [postgisRuntime],
      url: database.url,
      verifyContractSignature: false,
    });
    await db.execute(db.sql.public.place.insert(places).build());
    await db.execute(db.sql.public.area.insert([{ id: 1, boundary: square }]).build());
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await database?.drop();
  }, timeouts.spinUpPpgDev);

  type Places = typeof db.orm.public.Place;
  const namesOf = async (places: (all: Places) => Places): Promise<readonly string[]> =>
    (
      await places(db.orm.public.Place)
        .select('name')
        .orderBy((p) => p.id.asc())
        .all()
    ).map((row) => row.name);

  it('reads back each geometry it wrote', async () => {
    const rows = await db.orm.public.Place.select('id', 'location')
      .orderBy((p) => p.id.asc())
      .all();
    expect(rows).toEqual(places.map(({ id, location }) => ({ id, location })));
  });

  it('stDistance gives the planar distance in the units of the SRID', async () => {
    const rows = await db
      .query(
        db.sql.public.place
          .select('name')
          .select('distance', (f, fns) => fns.stDistance(f.location, origin))
          .orderBy((f) => f.id, { direction: 'asc' })
          .build(),
      )
      .toArray();
    expect(rows).toEqual([
      { name: 'corner', distance: 0 },
      { name: 'inside', distance: 5 },
      { name: 'outside', distance: Math.hypot(20, 20) },
    ]);
  });

  it('stDistance and stIntersectsBbox take a raw expression as either operand, and their results go into raw SQL', async () => {
    const rows = await db
      .query(
        db.sql.public.place
          .select((f, fns) => {
            const below = fns.raw`'SRID=4326;POINT(' || ${f.id} || ' 0)'`.returns('pg/geometry@1');
            const same = fns.raw`'SRID=4326;POINT(3 ' || ${f.id} + 2 || ')'`.returns(
              'pg/geometry@1',
            );
            return {
              distanceRight: fns.stDistance(f.location, below),
              distanceLeft: fns.stDistance(below, f.location),
              bboxRight: fns.stIntersectsBbox(f.location, same),
              bboxLeft: fns.stIntersectsBbox(same, f.location),
              doubled: fns.raw`2 * ${fns.stDistance(f.location, origin)} * 2`.returns(
                'pg/float8@1',
              ),
              negated: fns.raw`NOT ${fns.stIntersectsBbox(f.location, same)}`.returns('pg/bool@1'),
            };
          })
          .where((f, fns) => fns.eq(f.id, 2))
          .build(),
      )
      .toArray();
    expect(rows).toEqual([
      {
        distanceRight: Math.hypot(1, 4),
        distanceLeft: Math.hypot(1, 4),
        bboxRight: true,
        bboxLeft: true,
        doubled: 20,
        negated: false,
      },
    ]);
  });

  it('stDistanceSphere gives the distance in metres on a sphere', async () => {
    const rows = await db
      .query(
        db.sql.public.place
          .select('metres', (f, fns) => fns.stDistanceSphere(f.location, point(0, 1, 4326)))
          .where((f, fns) => fns.eq(f.id, 1))
          .build(),
      )
      .toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metres).toBeCloseTo(111_195, -1);
  });

  it('stDwithin keeps the geometries within a distance, inclusive', async () => {
    expect(await namesOf((all) => all.where((p) => p.location.stDwithin(origin, 5)))).toEqual([
      'corner',
      'inside',
    ]);
  });

  it('stContains is true when the receiver contains the argument', async () => {
    const containing = async (location: typeof origin) =>
      (
        await db.orm.public.Area.where((a) => a.boundary.stContains(location))
          .select('id')
          .all()
      ).map((row) => row.id);
    expect(await containing(point(3, 4, 4326))).toEqual([1]);
    expect(await containing(point(20, 20, 4326))).toEqual([]);
  });

  it('stWithin excludes a point on the boundary', async () => {
    expect(await namesOf((all) => all.where((p) => p.location.stWithin(square)))).toEqual([
      'inside',
    ]);
  });

  it('stIntersects includes a point on the boundary', async () => {
    expect(await namesOf((all) => all.where((p) => p.location.stIntersects(square)))).toEqual([
      'corner',
      'inside',
    ]);
  });

  it('stIntersectsBbox compares bounding boxes, not the geometries', async () => {
    expect(await namesOf((all) => all.where((p) => p.location.stIntersects(diagonal)))).toEqual([]);
    expect(await namesOf((all) => all.where((p) => p.location.stIntersectsBbox(diagonal)))).toEqual(
      ['corner', 'inside'],
    );
  });
});
