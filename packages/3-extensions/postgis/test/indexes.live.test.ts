/**
 * The indexes the README shows, created by `db init` on a PostGIS server and planned again from the same contract, and the queries each serves, shown with `EXPLAIN`.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Contract } from '@internal/contract/types';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import { createPostgresControlClient } from '@internal/postgres/control';
import postgres from '@internal/postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import { timeouts, withClient } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeEWKT } from '../src/core/ewkb';
import type { Geometry } from '../src/core/geojson';
import { geometry } from '../src/exports/column-types';
import postgisControl from '../src/exports/control';
import { point } from '../src/exports/geojson';
import postgis from '../src/exports/pack';
import postgisRuntime from '../src/exports/runtime';
import {
  createPostgisDatabase,
  type PostgisTestDatabase,
  postgisServerUrl,
  requirePostgisServer,
} from './postgis-server';
import { loadPslContract } from './psl-contract';

type PgClient = Parameters<Parameters<typeof withClient>[1]>[0];

const invocation = { cwd: process.cwd(), configPath: undefined, dbGiven: false };

const placeSchema = (indexes: string) => `extension postgis {}

model Place {
  id       Int                    @id
  location postgis.Geometry(4326)

${indexes}
  @@map("place")
}
`;

requirePostgisServer();

describe.runIf(postgisServerUrl)('PostGIS indexes against a PostGIS server', () => {
  let database: PostgisTestDatabase | undefined;
  let migrationsDir: string | undefined;

  afterEach(async () => {
    await database?.drop();
    database = undefined;
    if (migrationsDir !== undefined) await rm(migrationsDir, { recursive: true, force: true });
    migrationsDir = undefined;
  }, timeouts.spinUpPpgDev);

  async function init(contract: Contract<SqlStorage>): Promise<string> {
    database = await createPostgisDatabase(postgisServerUrl!);
    migrationsDir = await mkdtemp(join(tmpdir(), 'postgis-migrations-'));
    const client = createPostgresControlClient({
      connection: database.url,
      extensions: [postgisControl],
    });
    try {
      const applied = await client.dbInit({ invocation, contract, mode: 'apply', migrationsDir });
      if (!applied.ok) throw new Error(`db init failed: ${JSON.stringify(applied.failure)}`);
    } finally {
      await client.close();
    }
    return database.url;
  }

  async function replannedOperations(url: string, contract: Contract<SqlStorage>) {
    const client = createPostgresControlClient({ connection: url, extensions: [postgisControl] });
    try {
      const planned = await client.dbUpdate({
        invocation,
        contract,
        mode: 'plan',
        migrationsDir: migrationsDir!,
        answerQuestions: async () => [],
      });
      if (!planned.ok) throw new Error(`db update failed: ${JSON.stringify(planned.failure)}`);
      return planned.value.plan.operations.map((operation) => operation.id);
    } finally {
      await client.close();
    }
  }

  async function indexDefinitions(url: string): Promise<readonly string[]> {
    return withClient(url, async (client) => {
      const { rows } = await client.query<{ indexdef: string }>(
        "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'place' AND indexname <> 'place_pkey' ORDER BY indexname",
      );
      return rows.map((row) => row.indexdef);
    });
  }

  /** The indexes the query's plan reads, with sequential scans turned off in the transaction so a small table still shows the index. */
  async function indexesUsed(
    client: PgClient,
    query: { readonly sql: string; readonly params: readonly unknown[] },
  ): Promise<readonly IndexScan[]> {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL enable_seqscan = off');
      const { rows } = await client.query<{ 'QUERY PLAN': unknown }>(
        `EXPLAIN (FORMAT JSON) ${query.sql}`,
        query.params.map((param) =>
          typeof param === 'object' && param !== null ? encodeEWKT(param as Geometry) : param,
        ),
      );
      return indexScans(rows[0]?.['QUERY PLAN']);
    } finally {
      await client.query('ROLLBACK');
    }
  }

  // Pins a bug in the Postgres target: its introspection reads `spatial_ref_sys`, a table the postgis extension owns, as a table missing from the contract, so `db update` plans a drop of it. The fix, skipping tables an extension owns, goes in its own pull request and will change this expectation to an empty plan.
  it('creates GiST, SP-GiST, BRIN and geography cast indexes, and plans only a drop of spatial_ref_sys more', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = await loadPslContract(
      placeSchema(`  @@index([location], type: "gist", name: "place_location")
  @@index([location], type: "spgist", name: "place_location_spgist")
  @@index([location], type: "brin", name: "place_location_brin")
  @@index(expression: sql\`("location"::geography)\`, type: "gist", name: "place_location_geography")`),
    );

    const url = await init(contract);

    expect({
      indexes: await indexDefinitions(url),
      replanned: await replannedOperations(url, contract),
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?place_location_brin_[0-9a-f]{8}"? ON public\.place USING brin \(location\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?place_location_[0-9a-f]{8}"? ON public\.place USING gist \(location\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?place_location_geography_[0-9a-f]{8}"? ON public\.place USING gist \(\(\(location\)::geography\)\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?place_location_spgist_[0-9a-f]{8}"? ON public\.place USING spgist \(location\)$/,
        ),
      ],
      replanned: ['dropTable.spatial_ref_sys'],
    });
  });

  it('serves the order of _nearest and of distance, the maxDistance filter and dwithinMeters from the indexes', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = defineContract(
      { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { postgis } },
      ({ field, model, type }) => ({
        entities: [extension('postgis')],
        models: {
          Place: model('Place', {
            fields: {
              id: field.column(type.Int()).id(),
              location: field.column(geometry({ srid: 4326 })),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'place',
            indexes: [
              constraints.index([cols.location], {
                type: 'gist',
                options: {},
                name: 'place_location',
              }),
              constraints.index({
                expression: sql`("location"::geography)`,
                type: 'gist',
                options: {},
                name: 'place_location_geography',
              }),
            ],
          })),
        },
      }),
    );
    const url = await init(contract);
    const db = postgres({ contract, extensions: [postgisRuntime] });
    const Place = db.orm.public.Place;
    const here = point(0.5, 0.5, 4326);

    const used = await withClient(url, async (client) => {
      await client.query(
        'INSERT INTO place (id, location) SELECT n, ST_SetSRID(ST_MakePoint(n % 100, n / 100), 4326) FROM generate_series(1, 1000) AS n',
      );
      await client.query('ANALYZE place');
      return {
        nearest: await indexesUsed(
          client,
          db.toSql(Place.using.location_nearest(here).select('id').limit(5).prepared.all().plan),
        ),
        orderedByDistance: await indexesUsed(
          client,
          db.toSql(
            Place.orderBy((p) => p.location.distance(here).asc())
              .select('id')
              .limit(5)
              .prepared.all().plan,
          ),
        ),
        nearestWithin: await indexesUsed(
          client,
          db.toSql(
            Place.using
              .location_nearest(here, { maxDistance: 2 })
              .select('id')
              .limit(5)
              .prepared.all().plan,
          ),
        ),
        dwithinMeters: await indexesUsed(
          client,
          db.toSql(
            Place.where((p) => p.location.dwithinMeters(here, 100_000))
              .select('id')
              .prepared.all().plan,
          ),
        ),
      };
    });

    const location = expect.stringMatching(/^place_location_[0-9a-f]{8}$/);
    const byDistance = expect.stringContaining('<->');
    expect(used).toEqual({
      nearest: [{ index: location, orderBy: byDistance }],
      orderedByDistance: [{ index: location, orderBy: byDistance }],
      nearestWithin: [{ index: location, orderBy: undefined }],
      dwithinMeters: [
        {
          index: expect.stringMatching(/^place_location_geography_[0-9a-f]{8}$/),
          orderBy: undefined,
        },
      ],
    });
  });
});

interface IndexScan {
  readonly index: string;
  readonly orderBy: string | undefined;
}

/** Every index scan anywhere in an EXPLAIN plan tree, with the order the index itself serves, if any. */
function indexScans(node: unknown): readonly IndexScan[] {
  if (Array.isArray(node)) return node.flatMap(indexScans);
  if (node === null || typeof node !== 'object') return [];
  const { 'Index Name': index, 'Order By': orderBy } = node as Record<string, unknown>;
  const own =
    typeof index === 'string'
      ? [{ index, orderBy: typeof orderBy === 'string' ? orderBy : undefined }]
      : [];
  return [...own, ...Object.values(node).flatMap(indexScans)];
}
