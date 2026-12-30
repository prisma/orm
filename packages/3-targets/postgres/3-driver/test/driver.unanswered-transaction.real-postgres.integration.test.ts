import { type AddressInfo, connect, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { SqlConnectionError } from '@internal/sql-errors';
import type { SqlConnection, SqlDriver, SqlQueryable } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding, type PostgresBinding } from '../src/postgres-driver';
import { timedOut } from './sql-queryable-test-utils';

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const QUERY_TIMEOUT_MILLIS = 300;
const HELD_BACK_MILLIS = 450;
/** Runs for more than twice `query_timeout`, so pg drops the next statement without sending it. */
const SLOW = `SELECT pg_sleep(${(3 * QUERY_TIMEOUT_MILLIS) / 1000})`;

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
    'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the tests of unanswered transactions were skipped',
  ).toBeDefined();
});

type Driver = SqlDriver<PostgresBinding>;

describe.runIf(admin !== undefined)('when the wait for the server ends', () => {
  let tables = 0;
  let table = '';
  const cleanups: (() => Promise<unknown>)[] = [];

  const ask = async (sql: string) => {
    if (admin === undefined) throw new Error('No PostgreSQL server');
    return (await admin.query(sql)).rows;
  };
  const stored = async () =>
    (await ask(`SELECT value FROM ${table} ORDER BY id`)).map((row) => row.value);
  const openTransactions = () =>
    ask(
      `SELECT state FROM pg_stat_activity WHERE application_name = '${table}' AND state LIKE 'idle in transaction%'`,
    );

  const noOpenTransaction = () =>
    vi.waitFor(async () => expect(await openTransactions()).toEqual([]), {
      timeout: 3 * HELD_BACK_MILLIS,
    });

  beforeEach(async () => {
    table = `unanswered_${process.pid}_${tables++}`;
    await ask(`CREATE TABLE ${table} (id serial PRIMARY KEY, value text)`);
  }, timeouts.databaseOperation);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    await ask(`DROP TABLE ${table}`);
  }, timeouts.databaseOperation);

  afterAll(async () => {
    await admin?.end();
  }, timeouts.databaseOperation);

  /** Runs once, when the test calls it or else before the driver closes, which waits for held connections. */
  function atEnd(run: () => Promise<unknown>): () => Promise<unknown> {
    let running: Promise<unknown> | undefined;
    const once = () => (running ??= run());
    cleanups.push(once);
    return once;
  }

  /** The server's URL through a proxy that holds back the first message with `text` for longer than `query_timeout`. */
  async function holdingBack(text: string): Promise<string> {
    const url = new URL(serverUrl);
    const server = { port: Number(url.port || 5432), host: url.hostname };
    let holds = true;
    const proxy = createServer((client) => {
      const upstream = connect(server);
      let sent = Promise.resolve();
      client.on('data', (data) => {
        if (holds && data.includes(text)) {
          holds = false;
          sent = sent.then(() => sleep(HELD_BACK_MILLIS));
        }
        sent = sent.then(() => void upstream.write(data));
      });
      upstream.on('data', (data) => client.write(data));
      client.on('error', () => undefined);
      upstream.on('error', () => undefined);
      // What the client had sent still reaches the server, as on a real network.
      client.on('close', () => void sent.then(() => upstream.end()));
      upstream.on('close', () => client.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    cleanups.push(async () => void proxy.close());
    url.hostname = '127.0.0.1';
    url.port = String((proxy.address() as AddressInfo).port);
    return url.href;
  }

  async function config(text: string) {
    return {
      connectionString: await holdingBack(text),
      application_name: table,
      query_timeout: QUERY_TIMEOUT_MILLIS,
    };
  }

  async function openPool(text: string): Promise<Driver> {
    const pool = new pg.Pool({ ...(await config(text)), max: 1 });
    const driver = createBoundDriverFromBinding(
      { kind: 'pgPool', pool, ownedByDriver: true },
      { batchSize: 1 },
    );
    cleanups.push(() => driver.close());
    return driver;
  }

  async function openClient(text: string, kind: 'client' | 'supplied client'): Promise<Driver> {
    const client = new pg.Client(await config(text));
    const ownedByDriver = kind === 'client';
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver },
      { batchSize: 1 },
    );
    cleanups.push(async () => {
      await driver.close();
      if (!ownedByDriver) await client.end();
    });
    return driver;
  }

  const write = (on: SqlQueryable, value: string) =>
    on.execute({ sql: `INSERT INTO ${table} (value) VALUES ('${value}')` });
  const refusal = (lastStep: string) => ({
    code: 'DRIVER.NOT_CONNECTED',
    why: 'The server did not confirm the start or the end of a transaction on this connection, so the transaction may still be open. If it was a COMMIT that got no answer, its work may be stored.',
    nextActions: [
      {
        kind: 'user-choice',
        label:
          'If the last transaction on the connection wrote something, wait until the server has finished it, and check what was stored, before you run its work again.',
      },
      { kind: 'user-choice', label: lastStep },
    ],
  });
  const readWithCursor = async (on: SqlQueryable) => {
    for await (const _row of on.query({ sql: 'SELECT 1 AS n' })) {
      // read to the end
    }
  };

  const waits: Record<
    string,
    { readonly text: string; readonly run: (driver: Driver) => Promise<unknown> }
  > = {
    'the BEGIN before a cursor': { text: 'BEGIN', run: readWithCursor },
    'the COMMIT after a cursor': { text: 'COMMIT', run: readWithCursor },
    'the BEGIN before a cursor on a held connection': {
      text: 'BEGIN',
      run: (driver) =>
        releasing(driver, async (connection) => {
          await expect(readWithCursor(connection)).rejects.toMatchObject(timedOut);
          await expect(write(connection, 'refused')).rejects.toMatchObject({
            code: 'DRIVER.NOT_CONNECTED',
          });
          throw Object.assign(new Error(timedOut.message), timedOut);
        }),
    },
    'the BEGIN of a transaction': {
      text: 'BEGIN',
      run: (driver) => releasing(driver, (connection) => connection.beginTransaction()),
    },
    'the COMMIT of a transaction': {
      text: 'COMMIT',
      run: (driver) =>
        releasing(driver, async (connection) => (await connection.beginTransaction()).commit()),
    },
    'the ROLLBACK of a transaction': {
      text: 'ROLLBACK',
      run: (driver) =>
        releasing(driver, async (connection) => (await connection.beginTransaction()).rollback()),
    },
    'a ROLLBACK that was never sent, behind a statement that still runs': {
      text: 'no message is held back',
      run: (driver) =>
        releasing(driver, async (connection) => {
          const tx = await connection.beginTransaction();
          await expect(tx.execute({ sql: SLOW })).rejects.toMatchObject(timedOut);
          return tx.rollback();
        }),
    },
    'a SAVEPOINT, and the transaction is rolled back': {
      text: 'SAVEPOINT',
      run: (driver) =>
        releasing(driver, async (connection) => {
          const tx = await connection.beginTransaction();
          try {
            await tx.savepoint('sp_1');
          } finally {
            await tx.rollback();
          }
        }),
    },
  };

  async function releasing(
    driver: Driver,
    work: (connection: SqlConnection) => Promise<unknown>,
  ): Promise<unknown> {
    const connection = await driver.acquireConnection();
    try {
      return await work(connection);
    } finally {
      await connection.release();
    }
  }

  describe.each(Object.entries(waits))('for %s', (_, { text, run }) => {
    it.each([
      ['at once', 0],
      ['after the server has got it', 2 * HELD_BACK_MILLIS],
    ])(
      'the next caller of the pool gets a connection without a transaction, %s',
      async (_, pause) => {
        const driver = await openPool(text);
        await expect(run(driver)).rejects.toMatchObject(timedOut);
        await sleep(pause);

        await expect(write(driver, 'later')).resolves.toMatchObject({ affectedRows: 1 });

        expect(await stored()).toEqual(['later']);
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );
  });

  it(
    'for a cursor that a tracing library copied, the next caller of the pool gets a connection without a transaction',
    async () => {
      const query = pg.Client.prototype.query;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        first: unknown,
        ...rest: unknown[]
      ) {
        const statement =
          typeof first === 'object' && first !== null && 'read' in first ? { ...first } : first;
        return Reflect.apply(query, this, [statement, ...rest]);
      } as typeof query);
      const driver = await openPool('no message is held back');
      const slow = async () => {
        const rows = driver.query({ sql: SLOW });
        for await (const _row of rows) {
          // read to the end
        }
      };

      await expect(slow()).rejects.toMatchObject(timedOut);
      await expect(write(driver, 'later')).resolves.toMatchObject({ affectedRows: 1 });

      expect(await stored()).toEqual(['later']);
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  it.each(['commit', 'rollback'] as const)(
    'for %s(), the held connection takes no more statements, not even a rollback()',
    async (end) => {
      const driver = await openPool('no message is held back');
      const connection = await driver.acquireConnection();
      const release = atEnd(() => connection.release());
      const tx = await connection.beginTransaction();
      await expect(tx.execute({ sql: SLOW })).rejects.toMatchObject(timedOut);
      await expect(tx[end]()).rejects.toMatchObject(timedOut);

      const refused = refusal(
        'Release this connection if you took it yourself, and start again on another one. When the client has only one connection, create a new client.',
      );
      await expect(write(connection, 'refused')).rejects.toMatchObject(refused);
      await expect(tx.rollback()).rejects.toMatchObject(refused);
      await release();
      await write(driver, 'later');

      expect(await stored()).toEqual(['later']);
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  it(
    'for the rollback() of a savepoint, the transaction around it can no longer commit what it should have undone',
    async () => {
      const driver = await openPool('no message is held back');
      const connection = await driver.acquireConnection();
      const release = atEnd(() => connection.release());
      const tx = await connection.beginTransaction();
      const savepoint = await tx.savepoint('sp_1');
      await write(savepoint, 'to be undone');
      await expect(savepoint.execute({ sql: SLOW })).rejects.toMatchObject(timedOut);
      await expect(savepoint.rollback()).rejects.toMatchObject(timedOut);

      await expect(tx.commit()).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
      await release();
      await write(driver, 'later');

      expect(await stored()).toEqual(['later']);
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  it(
    'for a rollback() on a client the application supplied, no write is lost and the transaction ends',
    async () => {
      const client = new pg.Client(await config('no message is held back'));
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
      );
      cleanups.push(async () => {
        await driver.close();
        await client.end();
      });
      const connection = await driver.acquireConnection();
      const release = atEnd(() => connection.release());
      const tx = await connection.beginTransaction();
      await expect(
        tx.execute({ sql: `SELECT pg_sleep(${(5 * QUERY_TIMEOUT_MILLIS) / 1000})` }),
      ).rejects.toMatchObject(timedOut);
      const rolledBack = expect(tx.rollback()).rejects.toMatchObject(timedOut);
      const waiting = expect(write(driver, 'another caller')).rejects.toMatchObject({
        code: 'DRIVER.NOT_CONNECTED',
      });
      await rolledBack;
      await waiting;
      await release();

      await sleep(4 * QUERY_TIMEOUT_MILLIS);
      await noOpenTransaction();
      await client.query(`INSERT INTO ${table} (value) VALUES ('by the application')`);
      expect(await stored()).toEqual(['by the application']);
    },
    timeouts.databaseOperation,
  );

  it.each(['pool', 'client', 'supplied client'] as const)(
    'for a BEGIN whose connection was destroyed meanwhile, the caller gets a connection error without a code, on a %s',
    async (kind) => {
      const driver = kind === 'pool' ? await openPool('BEGIN') : await openClient('BEGIN', kind);
      const connection = await driver.acquireConnection();
      const starting = connection.beginTransaction().catch((error: unknown) => error);
      await sleep(QUERY_TIMEOUT_MILLIS / 5);

      await connection.destroy();

      const refused = await starting;
      expect(refused).toBeInstanceOf(SqlConnectionError);
      expect(refused).not.toHaveProperty('code');
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  it.each(['BEGIN', 'COMMIT'])(
    'for the %s around a cursor whose connection was destroyed meanwhile, the client that the application supplied ends in no transaction',
    async (held) => {
      const client = new pg.Client(await config(held));
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { batchSize: 1 },
      );
      cleanups.push(() => client.end());
      const connection = await driver.acquireConnection();
      const reading = readWithCursor(connection).catch((error: unknown) => error);
      await sleep(QUERY_TIMEOUT_MILLIS / 5);

      await connection.destroy();

      expect(await reading).toBeInstanceOf(SqlConnectionError);
      await sleep(HELD_BACK_MILLIS);
      await client.query({
        text: `INSERT INTO ${table} (value) VALUES ('by the application')`,
        query_timeout: timeouts.databaseOperation,
      } as pg.QueryConfig);
      expect(await stored()).toEqual(['by the application']);
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  it.each([true, false])(
    'for the BEGIN before a cursor, a direct client is given up, owned by the driver: %s',
    async (ownedByDriver) => {
      const client = new pg.Client(await config('BEGIN'));
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver },
        { batchSize: 1 },
      );
      cleanups.push(async () => {
        await driver.close();
        if (!ownedByDriver) await client.end();
      });

      await expect(readWithCursor(driver)).rejects.toMatchObject(timedOut);

      expect(driver.state).toBe('closed');
      const refused = refusal('Create a new client, with a new pg.Client if you pass one.');
      await expect(write(driver, 'later')).rejects.toMatchObject(refused);
      expect(() =>
        createBoundDriverFromBinding(
          { kind: 'pgClient', client, ownedByDriver },
          { disabled: true },
        ),
      ).toThrow(expect.objectContaining(refused));
      await sleep(2 * HELD_BACK_MILLIS);
      expect(await openTransactions()).toEqual([]);
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );
});
