/**
 * The PostGIS constructors, measures, metre distances, predicates, processing functions, aggregates and `<field>_nearest`, run against a PostGIS server through the SQL query builder and the ORM client.
 */

import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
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
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { postgis } },
  ({ field, model, type, rel }) => {
    const Place = model('Place', {
      fields: {
        id: field.column(type.Int()).id(),
        name: field.column(type.String()),
        regionId: field.column(type.Int()),
        location: field.column(geometry({ srid: 4326 })),
      },
    }).sql({ table: 'place' });
    const Region = model('Region', {
      fields: {
        id: field.column(type.Int()).id(),
        boundary: field.column(geometry({ srid: 4326 })),
      },
    })
      .relations({ places: rel.hasMany(Place, { by: 'regionId' }) })
      .sql({ table: 'region' });
    return { models: { Region, Place } };
  },
);

const square = (x: number, y: number, size: number) =>
  polygon(
    [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y],
    ],
    4326,
  );

const tenSquare = square(0, 0, 10);
const across: Geometry = {
  type: 'LineString',
  coordinates: [
    [-5, 5],
    [5, 5],
  ],
  srid: 4326,
};

type Position = readonly number[];

const byCoordinates = (a: Position, b: Position) => a[0]! - b[0]! || a[1]! - b[1]!;

/** Each polygon's distinct vertices, sorted, so a result can be compared whatever ring start, orientation and polygon order PostGIS chose. */
const polygonVertices = (geometry: Geometry | null) => {
  if (geometry?.type !== 'MultiPolygon') return geometry;
  const vertices = geometry.coordinates
    .map((rings) =>
      [...new Map(rings.flat().map((position) => [position.join(','), position])).values()].sort(
        byCoordinates,
      ),
    )
    .sort((a, b) => byCoordinates(a[0]!, b[0]!));
  return { type: geometry.type, vertices, srid: geometry.srid };
};

const places = [
  { id: 1, name: 'corner', regionId: 1, location: point(0, 0, 4326) },
  { id: 2, name: 'inside', regionId: 1, location: point(3, 4, 4326) },
  { id: 3, name: 'outside', regionId: 2, location: point(20, 20, 4326) },
];

requirePostgisServer();

describe.runIf(postgisServerUrl)('PostGIS functions against a PostGIS server', () => {
  let database: PostgisTestDatabase;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createPostgisDatabase(postgisServerUrl!);
    await withClient(database.url, async (client) => {
      await client.query(
        'CREATE TABLE region (id int4 PRIMARY KEY, boundary geometry(Geometry,4326) NOT NULL)',
      );
      await client.query(
        'CREATE TABLE place (id int4 PRIMARY KEY, name text NOT NULL, "regionId" int4 NOT NULL, location geometry(Geometry,4326) NOT NULL)',
      );
    });
    db = postgres({
      contract,
      extensions: [postgisRuntime],
      url: database.url,
      verifyContractSignature: false,
    });
    await db.execute(
      db.sql.public.region
        .insert([
          { id: 1, boundary: tenSquare },
          { id: 2, boundary: square(20, 20, 2) },
        ])
        .build(),
    );
    await db.execute(db.sql.public.place.insert(places).build());
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await database?.drop();
  }, timeouts.spinUpPpgDev);

  const first = async <Row>(plan: Parameters<typeof db.query<Row>>[0]): Promise<Row | undefined> =>
    (await db.query(plan).toArray())[0];

  it('stMakePoint and stMakeEnvelope build geometries, and stSetSrid and stTransform change their SRID', async () => {
    const row = await first(
      db.sql.public.region
        .select('point', (_f, fns) => fns.stMakePoint(3, 4, 4326))
        .select('bare', (_f, fns) => fns.stMakePoint(3, 4))
        .select('envelope', (f, fns) =>
          fns.stEquals(f.boundary, fns.stMakeEnvelope(0, 0, 10, 10, 4326)),
        )
        .select('relabelled', (_f, fns) => fns.stSetSrid(fns.stMakePoint(3, 4), 3857))
        .select('mercator', (_f, fns) => fns.stTransform(fns.stMakePoint(1, 0, 4326), 3857))
        .where((f, fns) => fns.eq(f.id, 1))
        .build(),
    );
    expect(row).toEqual({
      point: point(3, 4, 4326),
      bare: point(3, 4),
      envelope: true,
      relabelled: point(3, 4, 3857),
      mercator: {
        type: 'Point',
        coordinates: [expect.closeTo(111_319.49, 2), expect.closeTo(0, 6)],
        srid: 3857,
      },
    });
  });

  it('stArea, stLength and stPerimeter measure in the units of the SRID', async () => {
    const row = await first(
      db.sql.public.region
        .select('area', (f, fns) => fns.stArea(f.boundary))
        .select('perimeter', (f, fns) => fns.stPerimeter(f.boundary))
        .select('length', (_f, fns) => fns.stLength(across))
        .where((f, fns) => fns.eq(f.id, 1))
        .build(),
    );
    expect(row).toEqual({ area: 100, perimeter: 40, length: 10 });
  });

  it('stDistanceMeters and stDwithinMeters measure on the spheroid, in metres', async () => {
    const north = point(0, 1, 4326);
    const rows = await db
      .query(
        db.sql.public.place
          .select('name')
          .select('metres', (f, fns) => fns.stDistanceMeters(f.location, north))
          .select('within', (f, fns) => fns.stDwithinMeters(f.location, north, 111_000))
          .orderBy((f) => f.id, { direction: 'asc' })
          .build(),
      )
      .toArray();
    expect(rows).toEqual([
      { name: 'corner', metres: expect.closeTo(110_574.39, 1), within: true },
      { name: 'inside', metres: expect.any(Number), within: false },
      { name: 'outside', metres: expect.any(Number), within: false },
    ]);
  });

  it('the predicates compare the region with other geometries', async () => {
    const row = await first(
      db.sql.public.region
        .select('coversCorner', (f, fns) => fns.stCovers(f.boundary, point(0, 0, 4326)))
        .select('containsCorner', (f, fns) => fns.stContains(f.boundary, point(0, 0, 4326)))
        .select('coveredBy', (f, fns) => fns.stCoveredBy(f.boundary, square(-1, -1, 12)))
        .select('touchesCorner', (f, fns) => fns.stTouches(f.boundary, point(0, 0, 4326)))
        .select('touchesInside', (f, fns) => fns.stTouches(f.boundary, point(5, 5, 4326)))
        .select('crosses', (f, fns) => fns.stCrosses(across, f.boundary))
        .select('overlaps', (f, fns) => fns.stOverlaps(f.boundary, square(5, 5, 10)))
        .select('disjoint', (f, fns) => fns.stDisjoint(f.boundary, point(20, 20, 4326)))
        .select('equals', (f, fns) =>
          fns.stEquals(
            f.boundary,
            polygon(
              [
                [10, 10],
                [0, 10],
                [0, 0],
                [10, 0],
                [10, 10],
              ],
              4326,
            ),
          ),
        )
        .where((f, fns) => fns.eq(f.id, 1))
        .build(),
    );
    expect(row).toEqual({
      coversCorner: true,
      containsCorner: false,
      coveredBy: true,
      touchesCorner: true,
      touchesInside: false,
      crosses: true,
      overlaps: true,
      disjoint: true,
      equals: true,
    });
  });

  it('stBuffer and stCentroid build geometries from the region', async () => {
    const row = await first(
      db.sql.public.region
        .select('centroid', (f, fns) => fns.stCentroid(f.boundary))
        .select('bufferedArea', (_f, fns) => fns.stArea(fns.stBuffer(point(0, 0, 4326), 1)))
        .where((f, fns) => fns.eq(f.id, 1))
        .build(),
    );
    expect(row).toEqual({
      centroid: point(5, 5, 4326),
      bufferedArea: expect.closeTo(Math.PI, 1),
    });
  });

  it('the predicates and metre filters are field methods in the ORM client', async () => {
    type Places = typeof db.orm.public.Place;
    const names = async (filter: (all: Places) => Places) =>
      (
        await filter(db.orm.public.Place)
          .select('name')
          .orderBy((p) => p.id.asc())
          .all()
      ).map((row) => row.name);
    expect(await names((all) => all.where((p) => p.location.stCoveredBy(tenSquare)))).toEqual([
      'corner',
      'inside',
    ]);
    expect(await names((all) => all.where((p) => p.location.stTouches(tenSquare)))).toEqual([
      'corner',
    ]);
    expect(
      await names((all) =>
        all.where((p) => p.location.stDwithinMeters(point(0, 1, 4326), 111_000)),
      ),
    ).toEqual(['corner']);
    expect(
      await names((all) => all.where((p) => p.location.stDistance(point(3, 3, 4326)).lt(2))),
    ).toEqual(['inside']);
  });

  it('stExtent, stUnion and stCollect aggregate geometries in the query builder', async () => {
    const rows = await db
      .query(
        db.sql.public.place
          .select('extent', (f, fns) => fns.stExtent(f.location))
          .select('united', (f, fns) => fns.stUnion(f.location))
          .select('collected', (f, fns) => fns.stCollect(f.location))
          .where((f, fns) => fns.eq(f.regionId, 1))
          .build(),
      )
      .toArray();
    expect(rows).toEqual([
      {
        extent: polygon(
          [
            [0, 0],
            [0, 4],
            [3, 4],
            [3, 0],
            [0, 0],
          ],
          4326,
        ),
        united: {
          type: 'MultiPoint',
          coordinates: [
            [0, 0],
            [3, 4],
          ],
          srid: 4326,
        },
        collected: {
          type: 'MultiPoint',
          coordinates: [
            [0, 0],
            [3, 4],
          ],
          srid: 4326,
        },
      },
    ]);
  });

  it('stExtent, stUnion and stCollect are ORM aggregates and include reducers', async () => {
    const totals = await db.orm.public.Region.aggregate((aggregate) => ({
      union: aggregate.stUnion('boundary'),
    }));
    const regions = await db.orm.public.Region.select('id')
      .include('places', (places) => places.stCollect('location'))
      .orderBy((r) => r.id.asc())
      .all();
    const extents = await db.orm.public.Place.groupBy('regionId').aggregate((aggregate) => ({
      extent: aggregate.stExtent('location'),
    }));

    expect({ totals: { union: polygonVertices(totals.union) }, regions, extents }).toEqual({
      totals: {
        union: {
          type: 'MultiPolygon',
          vertices: [
            [
              [0, 0],
              [0, 10],
              [10, 0],
              [10, 10],
            ],
            [
              [20, 20],
              [20, 22],
              [22, 20],
              [22, 22],
            ],
          ],
          srid: 4326,
        },
      },
      regions: [
        {
          id: 1,
          places: {
            type: 'MultiPoint',
            coordinates: [
              [0, 0],
              [3, 4],
            ],
            srid: 4326,
          },
        },
        {
          id: 2,
          places: { type: 'MultiPoint', coordinates: [[20, 20]], srid: 4326 },
        },
      ],
      extents: expect.arrayContaining([
        {
          regionId: 1,
          extent: polygon(
            [
              [0, 0],
              [0, 4],
              [3, 4],
              [3, 0],
              [0, 0],
            ],
            4326,
          ),
        },
        { regionId: 2, extent: point(20, 20, 4326) },
      ]),
    });
  });

  it('stExtent over zero rows is null', async () => {
    const none = await db.orm.public.Place.where((p) => p.id.eq(-1)).aggregate((aggregate) => ({
      extent: aggregate.stExtent('location'),
    }));
    expect(none).toEqual({ extent: null });
  });

  it('<field>_nearest orders by distance, nearest first, and keeps those within maxDistance', async () => {
    const nearest = async (maxDistance?: number) =>
      (
        await db.orm.public.Place.using
          .location_nearest(
            point(2, 2, 4326),
            ...(maxDistance === undefined ? [] : [{ maxDistance }]),
          )
          .select('name')
          .all()
      ).map((row) => row.name);
    expect(await nearest()).toEqual(['inside', 'corner', 'outside']);
    expect(await nearest(3)).toEqual(['inside', 'corner']);
    expect(await nearest(Number.POSITIVE_INFINITY)).toEqual(['inside', 'corner', 'outside']);
    const byBareNumber = await db.orm.public.Place.using
      .location_nearest(point(2, 2, 4326), 3)
      .select('name')
      .all();
    expect(byBareNumber.map((row) => row.name)).toEqual(['inside', 'corner']);
    const withinMetres = await db.orm.public.Place.where((p) =>
      p.location.stDwithinMeters(point(2, 2, 4326), 400_000),
    )
      .using.location_nearest(point(2, 2, 4326))
      .select('name')
      .all();
    const byMetres = await db.orm.public.Place.where((p) =>
      p.location.stDwithinMeters(point(2, 2, 4326), 400_000),
    )
      .orderBy((p) => p.location.stDistanceMeters(point(2, 2, 4326)).asc())
      .select('name')
      .all();
    expect({ withinMetres, byMetres }).toEqual({
      withinMetres: [{ name: 'inside' }, { name: 'corner' }],
      byMetres: [{ name: 'inside' }, { name: 'corner' }],
    });
  });

  it('orders by metres with stDistanceMeters where <field>_nearest, which orders by degrees, gives another order', async () => {
    const ferryBuilding = point(-122.3937, 37.7955, 4326);
    await db.execute(
      db.sql.public.place
        .insert([
          { id: 11, name: 'east', regionId: 3, location: point(-122.3837, 37.7955, 4326) },
          { id: 12, name: 'north', regionId: 3, location: point(-122.3937, 37.8045, 4326) },
          { id: 13, name: 'far', regionId: 3, location: point(-122.2712, 37.8044, 4326) },
        ])
        .build(),
    );
    try {
      const byMetres = await db.orm.public.Place.where((p) =>
        p.location.stDwithinMeters(ferryBuilding, 5_000),
      )
        .orderBy((p) => p.location.stDistanceMeters(ferryBuilding).asc())
        .select('name')
        .limit(5)
        .all();
      const withMetres = await db.query(
        db.sql.public.place
          .select('name')
          .select('meters', (f, fns) => fns.stDistanceMeters(f.location, ferryBuilding))
          .where((f, fns) => fns.stDwithinMeters(f.location, ferryBuilding, 5_000))
          .orderBy((f, fns) => fns.stDistanceMeters(f.location, ferryBuilding), {
            direction: 'asc',
          })
          .limit(5)
          .build(),
      );
      const byDegrees = await db.orm.public.Place.where((p) => p.regionId.eq(3))
        .using.location_nearest(ferryBuilding)
        .select('name')
        .all();

      expect({ byMetres, withMetres, byDegrees }).toEqual({
        byMetres: [{ name: 'east' }, { name: 'north' }],
        withMetres: [
          { name: 'east', meters: expect.closeTo(880.7, 0) },
          { name: 'north', meters: expect.closeTo(999, 0) },
        ],
        byDegrees: [{ name: 'north' }, { name: 'east' }, { name: 'far' }],
      });
    } finally {
      await db.execute(
        db.sql.public.place
          .delete()
          .where((f, fns) => fns.eq(f.regionId, 3))
          .build(),
      );
    }
  });
});
