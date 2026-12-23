/**
 * The two ways the README gives for a `geometry(Point, 4326)` column, which `contract infer` cannot write: a `Raw` field on the column as it is, and the column changed to `geometry(Geometry, 4326)` with a check constraint that keeps the Point rule.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import { createPostgresControlClient } from '@internal/postgres/control';
import postgres from '@internal/postgres/runtime';
import { printPsl } from '@internal/psl-printer';
import { timeouts, withClient } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import postgisControl from '../src/exports/control';
import postgis from '../src/exports/pack';
import postgisRuntime from '../src/exports/runtime';
import {
  createPostgisDatabase,
  type PostgisTestDatabase,
  postgisServerUrl,
  requirePostgisServer,
} from './postgis-server';
import { loadPslContract } from './psl-contract';

const invocation = { cwd: process.cwd(), configPath: undefined, dbGiven: false };

const cafeSchema = (location: string, attributes = '') => `extension postgis {}

model Cafe {
  id       Int    @id
  location ${location}
${attributes}
  @@map("cafe")
}
`;

requirePostgisServer();

describe.runIf(postgisServerUrl)(
  'a geometry(Point, 4326) column',
  {
    timeout: timeouts.spinUpPpgDev,
  },
  () => {
    let database: PostgisTestDatabase;
    let migrationsDir: string;
    let client: ReturnType<typeof createPostgresControlClient>;

    beforeEach(async () => {
      database = await createPostgisDatabase(postgisServerUrl!);
      await query(
        'CREATE TABLE cafe (id int4 PRIMARY KEY, location geometry(Point, 4326) NOT NULL)',
      );
      await query(
        'INSERT INTO cafe SELECT n, ST_SetSRID(ST_MakePoint(n, n), 4326) FROM generate_series(1, 3) AS n',
      );
      await query('CREATE INDEX cafe_location_idx ON cafe USING gist (location)');
      migrationsDir = await mkdtemp(join(tmpdir(), 'postgis-point-'));
      client = createPostgresControlClient({ extensions: [postgisControl] });
      await client.connect(database.url);
    }, timeouts.spinUpPpgDev);

    afterEach(async () => {
      await client?.close();
      await database?.drop();
      await rm(migrationsDir, { recursive: true, force: true });
    }, timeouts.spinUpPpgDev);

    async function query<Row extends object>(text: string): Promise<readonly Row[]> {
      return withClient(database.url, async (pg) => (await pg.query<Row>(text)).rows);
    }

    async function plannedOperations(schema: string) {
      const planned = await client.dbUpdate({
        invocation,
        contract: await loadPslContract(schema),
        mode: 'plan',
        migrationsDir,
        answerQuestions: async () => [],
      });
      if (!planned.ok) throw new Error(`db update failed: ${JSON.stringify(planned.failure)}`);
      return planned.value.plan.operations.map((operation) => operation.id);
    }

    async function inferredSchema(from = client) {
      const document = await from.inferPslContract(await from.introspect({}));
      if (document === undefined) throw new Error('the Postgres family infers a PSL contract');
      return printPsl(document, { pslBlockDescriptors: from.getPslBlockDescriptors() });
    }

    it('stays as it is under a Raw field, with its GiST index', async () => {
      const schema = cafeSchema(
        'Raw(sql`geometry(Point,4326)`)',
        '  @@index([location], map: "cafe_location_idx", type: "gist")',
      );

      expect(await plannedOperations(schema)).toEqual([]);
    });

    it('is queried in metres with raw SQL under a Raw field', async () => {
      const contract = defineContract(
        {
          requiredCapabilities: [...postgres18, ...postgresDriver],
          extensions: { postgis },
        },
        ({ field, model, type }) => ({
          entities: [extension('postgis')],
          models: {
            Cafe: model('Cafe', {
              fields: {
                id: field.column(type.Int()).id(),
                location: field.column(type.Raw(sql`geometry(Point,4326)`)),
              },
            }).sql({ table: 'cafe' }),
          },
        }),
      );
      const db = postgres({
        contract,
        extensions: [postgisRuntime],
        url: database.url,
        verifyContractSignature: false,
      });
      try {
        const [lng, lat] = [2, 2];
        const nearest = await db.query(
          db.raw.sql`
            SELECT id, ST_Distance(location::geography, here) AS meters
            FROM cafe, CAST(ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326) AS geography) AS here
            WHERE ST_DWithin(location::geography, here, 200000)
            ORDER BY meters
            LIMIT 5`
            .returnsRow({ id: 'pg/int4@1', meters: 'pg/float8@1' })
            .build(),
        );

        expect(nearest).toEqual([
          { id: 2, meters: 0 },
          { id: 3, meters: expect.closeTo(156_829, -2) },
          { id: 1, meters: expect.closeTo(156_876, -2) },
        ]);
      } finally {
        await db.close();
      }
    });

    it('gets a schema with the Raw field from a copy of the database whose column was altered', async () => {
      const copy = await createPostgisDatabase(postgisServerUrl!);
      const copyClient = createPostgresControlClient({ extensions: [postgisControl] });
      try {
        await withClient(copy.url, async (pg) => {
          await pg.query(
            'CREATE TABLE cafe (id int4 PRIMARY KEY, location geometry(Point, 4326) NOT NULL)',
          );
          await pg.query('CREATE INDEX cafe_location_idx ON cafe USING gist (location)');
          await pg.query('CREATE VIEW cafe_location AS SELECT location FROM cafe');
          await pg.query('DROP VIEW cafe_location');
          await pg.query('ALTER TABLE cafe ALTER COLUMN location TYPE geometry(Geometry, 4326)');
        });
        await copyClient.connect(copy.url);
        const inferred = await inferredSchema(copyClient);
        expect(inferred).toContain('postgis.Geometry(4326)');

        expect(
          await plannedOperations(
            inferred
              .replace(/^\/\/.*$/gm, '')
              .replace('postgis.Geometry(4326)', 'Raw(sql`geometry(Point,4326)`)'),
          ),
        ).toEqual([]);
      } finally {
        await copyClient.close();
        await copy.drop();
      }
    });

    it('becomes postgis.Geometry(4326) after ALTER TABLE, which rewrites the table and its indexes, and the check keeps it to points', async () => {
      const files = () =>
        query<{ relname: string; relfilenode: number }>(
          "SELECT relname, relfilenode FROM pg_class WHERE relname IN ('cafe', 'cafe_location_idx') ORDER BY relname",
        );
      const rows = () =>
        query<{ id: number; location: string }>(
          'SELECT id, ST_AsText(location) AS location FROM cafe ORDER BY id',
        );
      await expect(inferredSchema()).rejects.toMatchObject({
        code: 'CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED',
      });
      const before = { files: await files(), rows: await rows() };

      await query(`ALTER TABLE cafe
  ALTER COLUMN location TYPE geometry(Geometry, 4326),
  ADD CONSTRAINT cafe_location_is_point CHECK (GeometryType(location) = 'POINT')`);

      const after = { files: await files(), rows: await rows() };
      expect(after.rows).toEqual(before.rows);
      expect(after.files.map((file) => file.relname)).toEqual(['cafe', 'cafe_location_idx']);
      for (const [index, file] of after.files.entries()) {
        expect(file.relfilenode).not.toBe(before.files[index]?.relfilenode);
      }
      await expect(
        query("INSERT INTO cafe VALUES (4, ST_GeomFromText('LINESTRING(0 0, 1 1)', 4326))"),
      ).rejects.toMatchObject({ constraint: 'cafe_location_is_point' });

      const inferred = await inferredSchema();
      expect(inferred).toMatch(/location +postgis\.Geometry\(4326\)/);
      expect(inferred).toContain('map: "cafe_location_is_point"');
      expect(await plannedOperations(inferred.replace(/^\/\/.*$/gm, ''))).toEqual([]);
    });

    it('has its check dropped by db update when the schema does not declare it', async () => {
      await query(`ALTER TABLE cafe
  ALTER COLUMN location TYPE geometry(Geometry, 4326),
  ADD CONSTRAINT cafe_location_is_point CHECK (GeometryType(location) = 'POINT')`);

      expect(
        await plannedOperations(
          cafeSchema(
            'postgis.Geometry(4326)',
            '  @@index([location], map: "cafe_location_idx", type: "gist")',
          ),
        ),
      ).toEqual([expect.stringContaining('cafe_location_is_point')]);
    });

    it('cannot change type while a view uses it', async () => {
      await query('CREATE VIEW cafe_location AS SELECT location FROM cafe');

      await expect(
        query('ALTER TABLE cafe ALTER COLUMN location TYPE geometry(Geometry, 4326)'),
      ).rejects.toThrow('cannot alter type of a column used by a view or rule');
    });
  },
);
