import type { PostgresDriverCreateOptions } from '@internal/driver-postgres/runtime';
import pgvector from '@internal/extension-pgvector/runtime';
import { RawQueryAst } from '@internal/sql-relational-core/ast';
import { planFromAst } from '@internal/sql-relational-core/plan';
import type { Runtime, SqlMiddleware } from '@internal/sql-runtime';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '../utils';
import { contract } from './fixtures/contract';

const plan = planFromAst<{ id: number }>(
  RawQueryAst.rows(['select generate_series(1, 3)::int4 as id'], {
    id: { codecId: 'pg/int4@1', nullable: false },
  }),
  contract,
);

const cursors: ReadonlyArray<
  readonly [string, NonNullable<PostgresDriverCreateOptions['cursor']>, cursorsSent: number]
> = [
  ['with a cursor that fetches one row at a time', { batchSize: 1 }, 1],
  ['without a cursor', { disabled: true }, 0],
];

describe.each(cursors)(
  'integration: an aborted query on a pool of one connection, %s',
  { timeout: timeouts.databaseOperation },
  (_name, cursor, cursorsSent) => {
    let database: DevDatabase;
    let pool: Pool;
    const opened: Runtime[] = [];

    beforeAll(async () => {
      database = await createDevDatabase();
      pool = new Pool({ connectionString: database.connectionString, max: 1 });
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      for (const runtime of opened) await runtime.close();
      await pool?.end();
      await database?.close();
    }, timeouts.spinUpPpgDev);

    async function runtimeWith(middleware: readonly SqlMiddleware[]): Promise<Runtime> {
      const runtime = await createTestRuntime(
        contract,
        { binding: { kind: 'pgPool', pool, ownedByDriver: false }, cursor },
        { verifyContractSignature: false, middleware, extensions: [pgvector] },
      );
      opened.push(runtime);
      return runtime;
    }

    async function cursorsSentBy(run: () => Promise<void>): Promise<number> {
      const client = await pool.connect();
      const query = vi.spyOn(client, 'query');
      client.release();
      try {
        await run();
        return query.mock.calls.filter(([sent]) => typeof sent === 'object' && 'submit' in sent)
          .length;
      } finally {
        query.mockRestore();
      }
    }

    async function expectConnectionToBeFree(runtime: Runtime): Promise<void> {
      expect({ total: pool.totalCount, idle: pool.idleCount }).toEqual({ total: 1, idle: 1 });
      expect(await runtime.query(plan)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
      const client = await pool.connect();
      try {
        // Two statements have one transaction id only inside a transaction that was left open.
        const first = await client.query('select pg_current_xact_id()::text as id');
        const second = await client.query('select pg_current_xact_id()::text as id');
        expect(second.rows).not.toEqual(first.rows);
      } finally {
        client.release();
      }
    }

    it('is refused between two rows of a loop, and gives its connection back', async () => {
      const runtime = await runtimeWith([]);
      const controller = new AbortController();
      const read: number[] = [];

      const sent = await cursorsSentBy(() =>
        expect(
          (async () => {
            for await (const { id } of runtime.query(plan, { signal: controller.signal })) {
              read.push(id);
              controller.abort();
            }
          })(),
        ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'stream' } }),
      );

      expect({ read, sent }).toEqual({ read: [1], sent: cursorsSent });
      await expectConnectionToBeFree(runtime);
    });

    it.each([
      ['awaited', false],
      ['looped over', true],
    ])('is refused during onRow, and gives its connection back: %s', async (_way, loops) => {
      const controller = new AbortController();
      const seen: unknown[] = [];
      const runtime = await runtimeWith([
        {
          name: 'aborts',
          familyId: 'sql',
          async onRow(row) {
            seen.push(row['id']);
            controller.abort();
          },
        },
      ]);

      await expect(
        (async () => {
          const rows = runtime.query(plan, { signal: controller.signal });
          if (loops) for await (const _row of rows);
          else await rows;
        })(),
      ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED' });

      expect(seen).toHaveLength(1);
      await expectConnectionToBeFree(runtime);
    });
  },
);
