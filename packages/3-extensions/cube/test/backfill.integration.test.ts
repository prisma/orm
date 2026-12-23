/**
 * The data transform the README writes for `--backfill`: its queries come from a client with the cube pack, as in a `migration.ts`, and the control adapter composed with the pack turns them into SQL.
 */

import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import postgres from '@internal/postgres/runtime';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { dataTransform } from '@internal/target-postgres/data-transform';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import cubeDescriptor from '../src/exports/control';
import cube from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const controlAdapter = postgresAdapterDescriptor.create(
  createControlStack({
    family: sqlFamilyDescriptor,
    target: postgresTargetDescriptor,
    adapter: postgresAdapterDescriptor,
    driver: postgresDriverDescriptor,
    extensions: [cubeDescriptor],
  }),
);

describe('filling a required cube column with --backfill', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('writes the value into the rows that have none', async () => {
    const db = postgres({ contract, extensions: [cube] });
    const transform = await dataTransform(
      contract,
      'backfill-place-position',
      {
        check: () =>
          db.sql.public.place
            .select('id')
            .where((f, fns) => fns.eq(f.position, null))
            .limit(1)
            .build(),
        run: () =>
          db.sql.public.place
            .update({ position: [0, 0] })
            .where((f, fns) => fns.eq(f.position, null))
            .build(),
      },
      controlAdapter,
    );

    const rows = await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION cube');
      await client.query('CREATE TABLE place (id int4 PRIMARY KEY)');
      await client.query('INSERT INTO place VALUES (1)');
      await client.query('ALTER TABLE place ADD COLUMN position cube');
      for (const step of transform.execute) await client.query(step.sql, [...(step.params ?? [])]);
      await client.query('ALTER TABLE place ALTER COLUMN position SET NOT NULL');
      return (await client.query('SELECT id, position::text FROM place')).rows;
    });

    expect(rows).toEqual([{ id: 1, position: '(0, 0)' }]);
  });
});
