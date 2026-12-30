/**
 * The SQL each PostGIS operation, aggregate and collection method renders, through the SQL query builder and the ORM client, without a database.
 */

import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import { geometry } from '../src/exports/column-types';
import { point, polygon } from '../src/exports/geojson';
import postgis from '../src/exports/pack';
import postgisRuntime from '../src/exports/runtime';

const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { postgis } },
  ({ field, model, type, rel }) => {
    const Place = model('Place', {
      fields: {
        id: field.column(type.Int()).id(),
        regionId: field.column(type.Int()),
        location: field.column(geometry({ srid: 4326 })),
      },
    }).sql({ table: 'place' });
    const Region = model('Region', { fields: { id: field.column(type.Int()).id() } })
      .relations({ places: rel.hasMany(Place, { by: 'regionId' }) })
      .sql({ table: 'region' });
    return { models: { Region, Place } };
  },
);

const db = postgres({ contract, extensions: [postgisRuntime] });
const here = point(1, 2, 4326);
const square = polygon(
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0],
  ],
  4326,
);

const place = db.sql.public.place;
const sqlOf = (plan: Parameters<typeof db.toSql>[0]): string => db.toSql(plan).sql;
const selecting = (expression: string) => `SELECT ${expression} AS "value" FROM "public"."place"`;

describe('the SQL of the PostGIS operations', () => {
  it('stSetSrid, stTransform and stBuffer take the geometry and a number', () => {
    expect([
      sqlOf(place.select('value', (f, fns) => fns.stSetSrid(f.location, 3857)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stTransform(f.location, 3857)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stBuffer(f.location, 3857)).build()),
    ]).toEqual([
      selecting('ST_SetSRID("place"."location", $1)'),
      selecting('ST_Transform("place"."location", ($1)::int4)'),
      selecting('ST_Buffer("place"."location", $1)'),
    ]);
  });

  it('stArea, stLength, stPerimeter and stCentroid take the geometry alone', () => {
    expect([
      sqlOf(place.select('value', (f, fns) => fns.stArea(f.location)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stLength(f.location)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stPerimeter(f.location)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stCentroid(f.location)).build()),
    ]).toEqual([
      selecting('ST_Area("place"."location")'),
      selecting('ST_Length("place"."location")'),
      selecting('ST_Perimeter("place"."location")'),
      selecting('ST_Centroid("place"."location")'),
    ]);
  });

  it('the predicates, stDistance and stDistanceMeters take two geometries', () => {
    expect([
      sqlOf(place.select('value', (f, fns) => fns.stCovers(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stCoveredBy(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stTouches(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stCrosses(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stOverlaps(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stDisjoint(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stEquals(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stDistanceMeters(f.location, square)).build()),
      sqlOf(place.select('value', (f, fns) => fns.stDistance(f.location, square)).build()),
    ]).toEqual([
      selecting('ST_Covers("place"."location", $1::geometry)'),
      selecting('ST_CoveredBy("place"."location", $1::geometry)'),
      selecting('ST_Touches("place"."location", $1::geometry)'),
      selecting('ST_Crosses("place"."location", $1::geometry)'),
      selecting('ST_Overlaps("place"."location", $1::geometry)'),
      selecting('ST_Disjoint("place"."location", $1::geometry)'),
      selecting('ST_Equals("place"."location", $1::geometry)'),
      selecting('ST_Distance(("place"."location")::geography, ($1::geometry)::geography)'),
      selecting('(("place"."location") <-> ($1::geometry))'),
    ]);
  });

  it('stDwithinMeters casts both geometries to geography', () => {
    expect(
      sqlOf(place.select('value', (f, fns) => fns.stDwithinMeters(f.location, here, 500)).build()),
    ).toBe(
      'SELECT ST_DWithin(("place"."location")::geography, ($1::geometry)::geography, $2) AS "value" FROM "public"."place"',
    );
  });

  it('stMakePoint builds a point, with an SRID when one is given', () => {
    expect(sqlOf(place.select('value', (_f, fns) => fns.stMakePoint(1, 2)).build())).toBe(
      'SELECT ST_MakePoint($1, $2) AS "value" FROM "public"."place"',
    );
    expect(sqlOf(place.select('value', (_f, fns) => fns.stMakePoint(1, 2, 4326)).build())).toBe(
      'SELECT ST_SetSRID(ST_MakePoint($1, $2), $3) AS "value" FROM "public"."place"',
    );
  });

  it('stMakeEnvelope builds a rectangle', () => {
    expect(
      sqlOf(place.select('value', (_f, fns) => fns.stMakeEnvelope(0, 0, 1, 1, 4326)).build()),
    ).toBe('SELECT ST_MakeEnvelope($1, $2, $3, $4, $5) AS "value" FROM "public"."place"');
  });
});

describe('the SQL of the PostGIS aggregates', () => {
  it.each([
    [
      'stExtent',
      'ST_SetSRID(CAST(ST_Extent("place"."location") AS geometry), MAX(ST_SRID("place"."location")))',
    ],
    ['stUnion', 'ST_Union("place"."location")'],
    ['stCollect', 'ST_Collect("place"."location")'],
  ] as const)('%s aggregates the geometries', (name, rendered) => {
    const plan = db.sql.public.place.select('value', (f, fns) => fns[name](f.location)).build();
    expect(db.toSql(plan).sql).toBe(`SELECT ${rendered} AS "value" FROM "public"."place"`);
  });

  it('cannot be passed to another function', () => {
    expect(() =>
      place.select('value', (f, fns) => fns.stArea(fns.stCollect(f.location))).build(),
    ).toThrow("Aggregate operation 'stCollect' is projection-only");
  });
});

describe('the SQL of <field>_nearest', () => {
  it('orders by distance, the <-> operator, nearest first', () => {
    const plan = db.orm.public.Place.using.location_nearest(here).select('id').prepared.all().plan;
    expect(db.toSql(plan).sql).toMatchInlineSnapshot(
      `"SELECT "place"."id" AS "id" FROM "public"."place" ORDER BY (("place"."location") <-> ($1::geometry)) ASC"`,
    );
  });

  it('keeps the rows within maxDistance with ST_DWithin', () => {
    const plan = db.orm.public.Place.using
      .location_nearest(here, { maxDistance: 2 })
      .select('id')
      .prepared.all().plan;
    expect(db.toSql(plan).sql).toMatchInlineSnapshot(
      `"SELECT "place"."id" AS "id" FROM "public"."place" WHERE ST_DWithin("place"."location", $1::geometry, $2) ORDER BY (("place"."location") <-> ($3::geometry)) ASC"`,
    );
  });

  const nearest = (options: unknown) => () =>
    db.orm.public.Place.using
      .location_nearest(here, options as never)
      .select('id')
      .prepared.all();
  const meta = { model: 'Place', method: 'location_nearest', argument: 1 };

  it('takes a bare number as maxDistance, and Infinity as a limit that keeps every row', () => {
    const sqlWith = (maxDistanceOrOptions: number | { maxDistance: number }) => {
      const { plan } = db.orm.public.Place.using
        .location_nearest(here, maxDistanceOrOptions)
        .select('id')
        .prepared.all();
      return db.toSql(plan);
    };
    expect([sqlWith(2), sqlWith({ maxDistance: Number.POSITIVE_INFINITY })]).toEqual([
      expect.objectContaining({
        sql: expect.stringContaining('WHERE ST_DWithin("place"."location", $1::geometry, $2)'),
        params: [expect.anything(), 2, expect.anything()],
      }),
      expect.objectContaining({
        params: [expect.anything(), Number.POSITIVE_INFINITY, expect.anything()],
      }),
    ]);
  });

  it('keeps a maxDistance the options object inherits', () => {
    const { plan } = db.orm.public.Place.using
      .location_nearest(here, Object.create({ maxDistance: 2 }))
      .select('id')
      .prepared.all();
    expect(db.toSql(plan).sql).toContain('WHERE ST_DWithin("place"."location", $1::geometry, $2)');
  });

  it('refuses a value it cannot print, with the structured error', () => {
    const unprintable = Object.defineProperties(Object.create(null), {
      toString: { value: null },
      [Symbol.toStringTag]: {
        get() {
          throw new Error('no tag');
        },
      },
    });
    expect(nearest({ maxDistance: unprintable })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'Cannot call location_nearest on Place: maxDistance [unprintable value] is not a number',
      }),
    );
  });

  it.each([
    [null, 'null'],
    ['3', '"3"'],
    [[3], '3'],
  ])('refuses %j as the second argument', (received, shown) => {
    expect(nearest(received)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot call location_nearest on Place: the second argument ${shown} is neither a number nor an options object`,
        meta: { ...meta, problem: 'option-invalid', received },
      }),
    );
  });

  it('refuses NaN as the second argument', () => {
    expect(nearest(Number.NaN)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot call location_nearest on Place: maxDistance NaN is not a number',
        meta: { ...meta, problem: 'option-invalid', received: Number.NaN },
      }),
    );
  });

  it('refuses maxDistance given as undefined, so the filter is not dropped', () => {
    expect(nearest({ maxDistance: undefined })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot call location_nearest on Place: option maxDistance is undefined',
        meta: { ...meta, field: 'maxDistance', problem: 'undefined-argument' },
      }),
    );
  });

  it.each([
    [Number.NaN, 'maxDistance NaN is not a number'],
    ['3', 'maxDistance "3" is not a number'],
    [-1, 'maxDistance -1 is negative'],
    [JSON.parse('{"toString":null}'), 'maxDistance [object Object] is not a number'],
  ])('refuses maxDistance %j', (maxDistance, message) => {
    expect(nearest({ maxDistance })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot call location_nearest on Place: ${message}`,
        meta: { ...meta, field: 'maxDistance', problem: 'option-invalid', received: maxDistance },
      }),
    );
  });

  it('refuses an option it does not know', () => {
    expect(nearest({ meters: true })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot call location_nearest on Place: the option "meters" is not "maxDistance"',
        meta: { ...meta, field: 'meters', problem: 'option-invalid', received: true },
      }),
    );
  });
});
