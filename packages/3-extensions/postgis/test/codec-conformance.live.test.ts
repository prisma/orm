/**
 * Conformance for `pg/geometry@1` against a PostGIS server: the codec writes EWKT, the database returns HEXEWKB, and both the row and the JSON projection read back to the geometry written.
 */

import postgresRuntimeDriverDescriptor from '@internal/driver-postgres/runtime';
import type {
  ConformanceConnection,
  PostgresCodecConformanceCase,
} from '@internal/postgres-codec-testkit';
import { runPostgresCodecProjection } from '@internal/postgres-codec-testkit';
import { timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgisGeometryDescriptor } from '../src/core/codecs';
import { postgisGeometry } from '../src/core/data-types';
import type { Geometry } from '../src/core/geojson';
import {
  createPostgisDatabase,
  type PostgisTestDatabase,
  postgisServerUrl,
  requirePostgisServer,
} from './postgis-server';

function geometryCase(
  label: string,
  value: Geometry | readonly (Geometry | null)[],
  options: {
    readonly srid?: number;
    readonly many?: true;
  } = {},
): PostgresCodecConformanceCase {
  const { srid, many } = options;
  return {
    codecId: 'pg/geometry@1',
    descriptor: postgisGeometryDescriptor,
    dataType: postgisGeometry,
    label,
    value,
    ...(srid === undefined
      ? {}
      : { typeParams: { srid }, columnType: `geometry(Geometry,${srid})` }),
    ...(many === undefined ? {} : { many }),
  };
}

const square = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
] as const;
const hole = [
  [2, 2],
  [4, 2],
  [4, 4],
  [2, 4],
  [2, 2],
] as const;

const cases: readonly PostgresCodecConformanceCase[] = [
  geometryCase('a point without an SRID', { type: 'Point', coordinates: [1, 2] }),
  geometryCase(
    'a point in an SRID 4326 column',
    { type: 'Point', coordinates: [-122.4194, 37.7749], srid: 4326 },
    { srid: 4326 },
  ),
  geometryCase(
    'a line string',
    {
      type: 'LineString',
      coordinates: [
        [-1.5, 0.25],
        [3, -4],
        [5.125, 6],
      ],
      srid: 4326,
    },
    { srid: 4326 },
  ),
  geometryCase(
    'a polygon with a hole',
    { type: 'Polygon', coordinates: [square, hole], srid: 4326 },
    { srid: 4326 },
  ),
  geometryCase(
    'a multi point',
    {
      type: 'MultiPoint',
      coordinates: [
        [0, 0],
        [1, 1],
      ],
      srid: 3857,
    },
    { srid: 3857 },
  ),
  geometryCase('a multi line string', {
    type: 'MultiLineString',
    coordinates: [
      [
        [0, 0],
        [1, 1],
      ],
      [
        [2, 2],
        [3, 3],
      ],
    ],
  }),
  geometryCase(
    'a multi polygon',
    { type: 'MultiPolygon', coordinates: [[square], [hole]], srid: 4326 },
    { srid: 4326 },
  ),
  {
    codecId: 'pg/geometry@1',
    descriptor: postgisGeometryDescriptor,
    dataType: postgisGeometry,
    label: 'a null column',
    value: null,
    nullValue: true,
  },
];

const listCases: readonly PostgresCodecConformanceCase[] = [
  geometryCase(
    'a column of several geometries',
    [
      { type: 'Point', coordinates: [1, 2], srid: 4326 },
      { type: 'LineString', coordinates: [...square], srid: 4326 },
    ],
    { many: true },
  ),
  geometryCase(
    'a column of geometries with a null element',
    [{ type: 'Point', coordinates: [1, 2] }, null],
    { many: true },
  ),
];

requirePostgisServer();

describe.runIf(postgisServerUrl)('PostGIS geometry codec against a PostGIS server', () => {
  let database: PostgisTestDatabase | undefined;
  const driver = postgresRuntimeDriverDescriptor.create();
  let connection: ConformanceConnection | undefined;

  beforeAll(async () => {
    database = await createPostgisDatabase(postgisServerUrl!);
    await driver.connect({ kind: 'url', url: database.url });
    connection = {
      async query(sql, params) {
        const rows: Record<string, unknown>[] = [];
        for await (const row of driver.query<Record<string, unknown>>({
          sql,
          params: [...(params ?? [])],
        })) {
          rows.push(row);
        }
        return rows;
      },
    };
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await driver.close();
    connection = undefined;
    await database?.drop();
    database = undefined;
  }, timeouts.spinUpPpgDev);

  for (const conformanceCase of cases) {
    it(`pg/geometry@1 (${conformanceCase.label}) reads the same through its projection as through a row`, async () => {
      const outcome = await runPostgresCodecProjection(connection!, conformanceCase);
      expect(outcome.failure).toBeUndefined();
    });
  }

  for (const conformanceCase of listCases) {
    it.fails(`pg/geometry@1 (${conformanceCase.label}) does not round-trip yet`, async () => {
      const outcome = await runPostgresCodecProjection(connection!, conformanceCase);
      expect(outcome.failure).toBeUndefined();
    });

    it(`pg/geometry@1 (${conformanceCase.label}) cannot be written yet, because PostGIS separates the elements of a geometry array with a colon, not a comma`, async () => {
      await expect(runPostgresCodecProjection(connection!, conformanceCase)).rejects.toThrow(
        /malformed array literal/,
      );
    });
  }

  it('writes EWKT and reads the HEXEWKB the database prints', async () => {
    const outcome = await runPostgresCodecProjection(
      connection!,
      geometryCase(
        'a point in an SRID 4326 column',
        { type: 'Point', coordinates: [1, 2], srid: 4326 },
        { srid: 4326 },
      ),
    );
    expect(outcome.rowWire).toBe('0101000020E6100000000000000000F03F0000000000000040');
  });

  it('refuses a geometry in another SRID than the column', async () => {
    await expect(
      runPostgresCodecProjection(
        connection!,
        geometryCase(
          'a point in SRID 3857 in an SRID 4326 column',
          { type: 'Point', coordinates: [1, 2], srid: 3857 },
          { srid: 4326 },
        ),
      ),
    ).rejects.toThrow(/SRID \(3857\) does not match column SRID \(4326\)/);
  });
});
