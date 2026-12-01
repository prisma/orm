import postgresDriver from '@internal/driver-postgres/runtime';
import { timeouts } from '@repo/test-utils';
import { Client, Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import postgres from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const connectionString = process.env['POSTGRES_TIMEOUT_TEST_URL'] ?? '';
afterEach(() => vi.restoreAllMocks());

describe.skipIf(connectionString === '')('native PostgreSQL transaction boundaries', () => {
  it(
    'rejects a COMMIT that PostgreSQL settles as ROLLBACK after a caught SQL error',
    async () => {
      const pool = new Pool({ connectionString, max: 1 });
      const db = postgres({ contract, pg: pool, verifyMarker: false });
      try {
        await expect(
          db.transaction(async (tx) => {
            await expect(
              tx
                .query(tx.raw.sql`SELECT 1 / 0 AS value`.returnsRow({ value: 'pg/int4@1' }).build())
                .toArray(),
            ).rejects.toMatchObject({ sqlState: '22012' });
            return { committed: true };
          }),
        ).rejects.toMatchObject({
          code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
          cause: { code: 'DRIVER.TRANSACTION_ROLLED_BACK' },
        });
        await expect(db.transaction(async () => 42)).resolves.toBe(42);
      } finally {
        await db.close();
        await pool.end();
      }
    },
    timeouts.databaseOperation,
  );

  it.each(['marker', 'begin'] as const)(
    'closes a physical connection with a hung %s during startup and retries on a fresh lease',
    async (phase) => {
      const pool = new Pool({ connectionString, max: 1 });
      const closed: Promise<void>[] = [];
      let armed = true;
      let intercepted = false;
      pool.on('connect', (client) => {
        closed.push(new Promise<void>((resolve) => client.once('end', resolve)));
        const query = client.query.bind(client);
        Object.defineProperty(client, 'query', {
          configurable: true,
          value(...args: unknown[]) {
            const request = args[0];
            const text =
              typeof request === 'string'
                ? request
                : typeof request === 'object' && request !== null && 'text' in request
                  ? request.text
                  : undefined;
            if (
              armed &&
              typeof text === 'string' &&
              ((phase === 'marker' && text.includes('information_schema')) ||
                (phase === 'begin' && text.startsWith('BEGIN')))
            ) {
              intercepted = true;
              const delayed =
                phase === 'marker'
                  ? `SELECT marker_probe.* FROM (SELECT pg_sleep(30)) AS delay LEFT JOIN LATERAL (${text}) AS marker_probe ON TRUE`
                  : `${text}; SELECT pg_sleep(30)`;
              const replacement =
                typeof request === 'string'
                  ? delayed
                  : {
                      ...(typeof request === 'object' && request !== null ? request : {}),
                      text: delayed,
                    };
              return Reflect.apply(query, client, [replacement, ...args.slice(1)]);
            }
            return Reflect.apply(query, client, args);
          },
        });
      });
      const db = postgres({
        contract,
        pg: pool,
        verifyMarker: phase === 'marker' ? 'onFirstUse' : false,
      });
      try {
        await pool.query('SELECT 1');
        const expiredSocket = closed[0];
        const callback = vi.fn(async () => 42);
        await expect(db.transaction(callback, { startTimeout: 100 })).rejects.toMatchObject({
          code: 'RUNTIME.TRANSACTION_START_TIMEOUT',
        });
        expect(intercepted).toBe(true);
        expect(callback).not.toHaveBeenCalled();
        expect(expiredSocket).toBeDefined();
        await expiredSocket;
        expect(pool.totalCount).toBe(0);
        armed = false;
        await expect(db.transaction(async () => 42, { startTimeout: 1000 })).resolves.toBe(42);
        expect(closed).toHaveLength(2);
      } finally {
        await db.close();
        await pool.end();
      }
    },
    timeouts.databaseOperation,
  );

  it.each(['pooled', 'owned', 'supplied'] as const)(
    'discards a %s connection with a parked cursor and accepts a fresh binding',
    async (transport) => {
      const created = vi.spyOn(postgresDriver, 'create');
      const pool = new Pool({ connectionString, max: 1 });
      const client = new Client({ connectionString });
      const ended = vi.spyOn(client, 'end');
      const options = { contract, verifyMarker: false as const, cursor: { batchSize: 1 } };
      const db =
        transport === 'owned'
          ? await postgresServerless(options).connect({ url: connectionString })
          : postgres({ ...options, pg: transport === 'pooled' ? pool : client });
      try {
        await db.execute(
          db.raw.sql`CREATE TEMP TABLE timeout_rows (id INT)`.affectedCount().build(),
        );
        const driver = created.mock.results.at(-1)?.value;
        if (driver === undefined) throw new Error('Expected created driver');
        const identity = db.raw.sql`SELECT pg_backend_pid() AS pid`
          .returnsRow({ pid: 'pg/int4@1' })
          .build();
        const before = await db.query(identity).toArray();
        let escaped: AsyncIterator<unknown> | undefined;
        await expect(
          db.transaction(
            async (tx) => {
              await tx.execute(
                tx.raw.sql`INSERT INTO timeout_rows VALUES (1)`.affectedCount().build(),
              );
              escaped = tx
                .query(
                  tx.raw.sql`SELECT generate_series(1, 100) AS id`
                    .returnsRow({ id: 'pg/int4@1' })
                    .build(),
                )
                [Symbol.asyncIterator]();
              expect(await escaped.next()).toEqual({ done: false, value: { id: 1 } });
              await new Promise<void>(() => {});
            },
            { timeout: 100 },
          ),
        ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' });
        if (escaped === undefined) throw new Error('Expected parked cursor');
        await expect(escaped.next()).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_CLOSED' });
        if (transport !== 'pooled') {
          expect(driver.state).toBe('closed');
          await expect(driver.acquireConnection()).rejects.toMatchObject({
            code: 'DRIVER.NOT_CONNECTED',
          });
          if (transport === 'supplied') {
            expect(ended).not.toHaveBeenCalled();
            expect((await client.query('SELECT id FROM timeout_rows')).rows).toEqual([]);
          }
          await driver.connect({
            kind: 'pgClient',
            client: new Client({ connectionString }),
            ownedByDriver: true,
          });
        }
        expect(await db.query(identity).toArray()).not.toEqual(before);
        await expect(db.transaction(async () => 42)).resolves.toBe(42);
      } finally {
        await db.close();
        await pool.end();
        if (transport === 'supplied') await client.end();
      }
    },
    timeouts.databaseOperation,
  );
});
