import { SqlConnectionError } from '@internal/sql-errors';
import type { PreparedStatementHandle, SqlQueryable } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import {
  type DyingConnectionsProxy,
  startDyingConnectionsProxy,
  targetOf,
  throughProxy,
} from './dying-connections-proxy';

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';

async function connectAdmin(): Promise<pg.Client | undefined> {
  const client = new pg.Client({
    connectionString: serverUrl,
    connectionTimeoutMillis: timeouts.databaseOperation,
  });
  try {
    await client.connect();
    return client;
  } catch {
    return undefined;
  }
}

const admin = await connectAdmin();

it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
  expect(
    admin,
    'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the tests of connections lost under a cursor were skipped',
  ).toBeDefined();
});

function preparedHandle(): PreparedStatementHandle {
  let name: unknown;
  return {
    get: () => name,
    set: (value) => {
      name = value;
    },
  };
}

describe.runIf(admin !== undefined)('a call whose connection is lost under a cursor ends', () => {
  let tables = 0;
  let table = '';
  let proxy: DyingConnectionsProxy;
  const cleanups: (() => Promise<unknown>)[] = [];

  const ask = async (sql: string) => {
    if (admin === undefined) throw new Error('No PostgreSQL server');
    return (await admin.query(sql)).rows;
  };
  const sessions = () => `FROM pg_stat_activity WHERE application_name = '${table}'`;

  afterAll(async () => {
    await admin?.end();
  }, timeouts.databaseOperation);

  beforeEach(async () => {
    table = `cursor_loss_${process.pid}_${tables++}`;
    await ask(`CREATE TABLE ${table} (id serial PRIMARY KEY, value text)`);
    await ask(`INSERT INTO ${table} (value) VALUES ('a'), ('b'), ('c')`);
    proxy = await startDyingConnectionsProxy(targetOf(serverUrl));
  }, timeouts.databaseOperation);

  afterEach(async () => {
    await ask('SELECT pg_advisory_unlock_all()');
    await proxy.close();
    for (const cleanup of cleanups.splice(0)) await cleanup();
    await ask(`DROP TABLE ${table}`);
  }, timeouts.databaseOperation);

  function open(kind: 'pool' | 'client', batchSize: number) {
    const connection = {
      connectionString: throughProxy(serverUrl, proxy.port),
      application_name: table,
    };
    const driver = createBoundDriverFromBinding(
      kind === 'pool'
        ? { kind: 'pgPool', pool: new pg.Pool({ ...connection, max: 1 }), ownedByDriver: true }
        : { kind: 'pgClient', client: new pg.Client(connection), ownedByDriver: true },
      { batchSize },
    );
    cleanups.push(() => driver.close());
    return driver;
  }

  /** Holds the lock that the statements below wait for. */
  const hold = () => ask(`SELECT pg_advisory_lock(${process.pid})`);
  const letGo = () => ask(`SELECT pg_advisory_unlock(${process.pid})`);
  const waited = `(SELECT pg_advisory_xact_lock_shared(${process.pid}))::text`;

  async function untilItWaits(): Promise<void> {
    await vi.waitFor(async () => {
      expect(await ask(`SELECT ${sessions()} AND wait_event = 'advisory'`)).toHaveLength(1);
    }, timeouts.databaseOperation);
  }

  const statements = {
    read: () => `SELECT value, ${waited} FROM ${table}`,
    write: () => `INSERT INTO ${table} (value) VALUES (${waited}), ('e') RETURNING value`,
  };

  const losses: Record<string, () => Promise<unknown>> = {
    'the network cuts it': async () => proxy.cutNow(),
    'the server ends it': () => ask(`SELECT pg_terminate_backend(pid) ${sessions()}`),
    'it is cut once the server has sent all rows': async () => {
      proxy.cutOnNextQuery();
      await letGo();
    },
  };

  async function readAll(on: SqlQueryable, sql: string, prepared: boolean): Promise<unknown[]> {
    const rows: unknown[] = [];
    for await (const row of on.query({
      sql,
      ...(prepared ? { preparedStatementHandle: preparedHandle() } : {}),
    })) {
      rows.push(row);
    }
    return rows;
  }

  const values = async () =>
    (await ask(`SELECT value FROM ${table} ORDER BY id`)).map((row) => row.value);

  describe.each(['pool', 'client'] as const)('on a %s', (kind) => {
    async function expectNextCall(driver: SqlQueryable): Promise<void> {
      const next = readAll(driver, 'SELECT 1 AS one', false);
      if (kind === 'pool') expect(await next).toEqual([{ one: '1' }]);
      else await expect(next).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
    }

    describe.each(Object.keys(losses))('when %s', (loss) => {
      it.each([
        ['read', false],
        ['read', true],
        ['write', false],
        ['write', true],
      ] as const)(
        'during the first read of a %s, on a prepared statement: %s',
        async (statement, prepared) => {
          const driver = open(kind, 100);
          await hold();
          const call = readAll(driver, statements[statement](), prepared);
          const ended = expect(call).rejects.toBeInstanceOf(SqlConnectionError);
          await untilItWaits();

          await losses[loss]?.();
          await ended;
          await letGo();

          await expectNextCall(driver);
          expect(await values()).toEqual(['a', 'b', 'c']);
        },
        timeouts.databaseOperation,
      );

      it(
        'during a write in a transaction',
        async () => {
          const driver = open(kind, 100);
          const connection = await driver.acquireConnection();
          const tx = await connection.beginTransaction();
          await hold();
          const ended = expect(readAll(tx, statements.write(), false)).rejects.toBeInstanceOf(
            SqlConnectionError,
          );
          await untilItWaits();

          await losses[loss]?.();
          await ended;
          await expect(tx.rollback()).rejects.toThrow();
          await connection.destroy();
          await letGo();

          await expectNextCall(driver);
          expect(await values()).toEqual(['a', 'b', 'c']);
        },
        timeouts.databaseOperation,
      );
    });

    it.each(['goes on', 'stops'])(
      'when the network cuts it between two reads and the caller %s',
      async (then) => {
        const driver = open(kind, 1);
        const read: unknown[] = [];

        const reading = (async () => {
          for await (const row of driver.query<{ value: string }>({
            sql: `SELECT value FROM ${table} ORDER BY id`,
          })) {
            read.push(row.value);
            proxy.cutNow();
            await vi.waitFor(() => expect(driver.state === 'closed' || kind === 'pool').toBe(true));
            if (then === 'stops') break;
          }
        })();

        await expect(reading).rejects.toThrow();
        expect(read).toEqual(['a']);
        await expectNextCall(driver);
      },
      timeouts.databaseOperation,
    );

    it.each(['goes on', 'stops'])(
      'when the network cuts it while the caller works on a batch, after the rows of that batch, if the caller %s',
      async (then) => {
        const driver = open(kind, 2);
        const read: unknown[] = [];

        const reading = (async () => {
          for await (const row of driver.query<{ value: string }>({
            sql: `SELECT value FROM ${table} ORDER BY id`,
          })) {
            read.push(row.value);
            if (read.length === 1) {
              proxy.cutNow();
              await vi.waitFor(() =>
                expect(driver.state === 'closed' || kind === 'pool').toBe(true),
              );
              await new Promise((resolve) => setTimeout(resolve, 50));
            } else if (then === 'stops') break;
          }
        })();

        await expect(reading).rejects.toThrow();
        expect(read).toEqual(['a', 'b']);
        await expectNextCall(driver);
      },
      timeouts.databaseOperation,
    );

    it(
      'when the server ends it in the middle of a batch, after the rows that had arrived',
      async () => {
        const driver = open(kind, 100);
        const read: string[] = [];

        const reading = (async () => {
          for await (const row of driver.query<{ n: string }>({
            sql: `SELECT n, repeat('x', 100000) AS fills_the_send_buffer, CASE WHEN n = 5 THEN pg_terminate_backend(pg_backend_pid()) END AS ends_it FROM generate_series(1, 9) n`,
          })) {
            read.push(row.n);
          }
        })();

        await expect(reading).rejects.toBeInstanceOf(SqlConnectionError);
        expect(read.length).toBeGreaterThan(0);
        expect(read).toEqual(['1', '2', '3', '4', '5'].slice(0, read.length));
        await expectNextCall(driver);
      },
      timeouts.databaseOperation,
    );

    it(
      'when it is cut at the COMMIT after the cursor',
      async () => {
        const driver = open(kind, 100);

        const reading = (async () => {
          for await (const _row of driver.query({ sql: `SELECT value FROM ${table} LIMIT 1` })) {
            proxy.cutOnNextQuery();
          }
        })();

        await expect(reading).rejects.toBeInstanceOf(SqlConnectionError);
        await expectNextCall(driver);
      },
      timeouts.databaseOperation,
    );

    it.each(['read', 'write'] as const)(
      'when the caller destroys it during a %s',
      async (statement) => {
        const driver = open(kind, 100);
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction();
        await hold();
        const ended = expect(readAll(tx, statements[statement](), false)).rejects.toThrow();
        await untilItWaits();

        await connection.destroy(new Error('the transaction took too long'));
        await ended;
        await letGo();

        await expectNextCall(driver);
        expect(await values()).toEqual(['a', 'b', 'c']);
      },
      timeouts.databaseOperation,
    );
  });
});
