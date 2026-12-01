import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from '../src/exports/runtime';
import { jsonNullContract } from './fixtures/json-null-contract';

describe('native PostgreSQL pool acquisition timeout', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  let pool: Pool;
  let db: ReturnType<typeof postgres<typeof jsonNullContract>>;

  beforeAll(async () => {
    let connectionString = process.env['POSTGRES_POOL_TIMEOUT_TEST_URL'];
    if (connectionString === undefined) {
      database = await createDevDatabase();
      connectionString = database.connectionString;
    }
    pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 100 });
    db = postgres({ contract: jsonNullContract, pg: pool, verifyMarker: false });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await pool?.end();
    await database?.close();
  }, timeouts.databaseOperation);

  it('classifies saturation at the native admission owner and recovers after release', async () => {
    const held = await pool.connect();
    try {
      const error: unknown = await db
        .query(db.raw.sql`SELECT 1 AS value`.returnsRow({ value: 'pg/int4@1' }).build())
        .toArray()
        .catch((error: unknown) => error);
      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({
        name: 'SqlConnectionError',
        kind: 'sql_connection',
        reason: 'pool_acquire_timeout',
        transient: true,
        cause: expect.any(Error),
      });
      expect(error).toMatchObject({
        cause: { message: 'timeout exceeded when trying to connect' },
      });
    } finally {
      held.release();
    }
    await expect(
      db.query(db.raw.sql`SELECT 2 AS value`.returnsRow({ value: 'pg/int4@1' }).build()).toArray(),
    ).resolves.toEqual([{ value: 2 }]);
  });

  it('reports the same admission reason before a transaction callback can run', async () => {
    const held = await pool.connect();
    let entered = false;
    try {
      await expect(
        db.transaction(async () => {
          entered = true;
        }),
      ).rejects.toMatchObject({ kind: 'sql_connection', reason: 'pool_acquire_timeout' });
      expect(entered).toBe(false);
    } finally {
      held.release();
    }
  });

  it('does not misclassify a statement error that uses the pool timeout message', async () => {
    const error: unknown = await db
      .execute(
        db.raw.sql`
      DO $$ BEGIN RAISE EXCEPTION 'timeout exceeded when trying to connect'; END $$
    `
          .affectedCount()
          .build(),
      )
      .catch((error: unknown) => error);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'SqlQueryError', kind: 'sql_query', sqlState: 'P0001' });
    expect(error).not.toHaveProperty('reason', 'pool_acquire_timeout');
  });
});
