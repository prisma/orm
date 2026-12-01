import {
  type RuntimeConnection,
  type RuntimeTransactionOptions,
  type TransactionContext,
  withTransaction,
} from '@internal/sql-runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type PostgresTransactionOptions } from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';
import { jsonNullContract } from './fixtures/json-null-contract';

describe('nested transaction option boundaries', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  let connectionString: string;
  let pool: Pool;
  let db: ReturnType<typeof postgres<typeof jsonNullContract>>;

  beforeAll(async () => {
    const supplied = process.env['POSTGRES_NESTED_OPTIONS_TEST_URL'];
    if (supplied === undefined) {
      database = await createDevDatabase();
      connectionString = database.connectionString;
    } else {
      connectionString = supplied;
    }
    pool = new Pool({ connectionString, max: 2 });
    db = postgres({ contract: jsonNullContract, pg: pool, verifyMarker: false });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await pool?.end();
    await database?.close();
  }, timeouts.databaseOperation);

  const nestedOptions = [
    { isolationLevel: 'Serializable' },
    { timeout: 1 },
    { startTimeout: 1 },
    {},
  ] satisfies PostgresTransactionOptions[];

  describe.each(['pooled', 'serverless'] as const)('%s callbacks', (transport) => {
    it.each(nestedOptions)(
      'refuses options %j even through a structurally widened host',
      async (options) => {
        const client =
          transport === 'pooled'
            ? db
            : await postgresServerless({ contract: jsonNullContract, verifyMarker: false }).connect(
                { url: connectionString },
              );
        try {
          await client.transaction(
            async (tx) => {
              // TypeScript permits a method with fewer parameters to satisfy this root shape.
              // The runtime must not silently drop the requested isolation or timeout policy.
              const widened: Pick<typeof db, 'transaction'> = tx;
              let entered = false;
              await expect(
                widened.transaction(async (inner) => {
                  entered = true;
                  return inner
                    .query(
                      inner.raw.sql`SHOW transaction_isolation`
                        .returnsRow({ transaction_isolation: 'pg/text@1' })
                        .build(),
                    )
                    .toArray();
                }, options),
              ).rejects.toMatchObject({ code: 'RUNTIME.SAVEPOINT_OPTIONS_UNSUPPORTED' });
              expect(entered).toBe(false);
              await expect(
                tx
                  .query(
                    tx.raw.sql`SHOW transaction_isolation`
                      .returnsRow({ transaction_isolation: 'pg/text@1' })
                      .build(),
                  )
                  .toArray(),
              ).resolves.toEqual([{ transaction_isolation: 'read committed' }]);
            },
            { isolationLevel: 'ReadCommitted' },
          );
        } finally {
          if (client !== db) await client.close();
        }
      },
    );
  });

  it('permits an explicitly omitted option without changing savepoint behavior', async () => {
    await db.transaction(async (tx) => {
      const widened: Pick<typeof db, 'transaction'> = tx;
      await expect(widened.transaction(async () => 42, undefined)).resolves.toBe(42);
    });
  });

  it('refuses callback options at the SQL-family context boundary', async () => {
    await withTransaction(db.runtime(), async (tx) => {
      const widened: {
        transaction<R>(
          fn: (nested: TransactionContext) => PromiseLike<R>,
          options?: RuntimeTransactionOptions,
        ): Promise<R>;
      } = tx;
      let entered = false;
      await expect(
        widened.transaction(
          async () => {
            entered = true;
          },
          { timeout: 1 },
        ),
      ).rejects.toMatchObject({ code: 'RUNTIME.SAVEPOINT_OPTIONS_UNSUPPORTED' });
      expect(entered).toBe(false);
    });
  });

  it('refuses options on a low-level savepoint before opening it', async () => {
    const connection = await db.runtime().connection();
    const transaction = await connection.transaction();
    let unexpectedSavepoint: Awaited<ReturnType<RuntimeConnection['transaction']>> | undefined;
    try {
      const widened: Pick<RuntimeConnection, 'transaction'> = transaction;
      await expect(
        widened.transaction({ timeout: 1 }).then((savepoint) => {
          unexpectedSavepoint = savepoint;
          return savepoint;
        }),
      ).rejects.toMatchObject({ code: 'RUNTIME.SAVEPOINT_OPTIONS_UNSUPPORTED' });
      await expect(
        transaction
          .query(db.raw.sql`SELECT 1 AS value`.returnsRow({ value: 'pg/int4@1' }).build())
          .toArray(),
      ).resolves.toEqual([{ value: 1 }]);
    } finally {
      try {
        await unexpectedSavepoint?.rollback();
        await transaction.rollback();
      } finally {
        await connection.release();
      }
    }
  });
});
