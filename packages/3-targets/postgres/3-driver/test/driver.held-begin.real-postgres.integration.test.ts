import { setTimeout as sleep } from 'node:timers/promises';
import type {
  PreparedStatementHandle,
  SqlConnection,
  SqlDriver,
  SqlTransaction,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import {
  type Interference,
  type RecordingProxy,
  startRecordingProxy,
  timeouts,
} from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding, type PostgresBinding } from '../src/postgres-driver';
import { queryRows } from './sql-queryable-test-utils';

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const beginWithFirstStatement = Symbol.for('@prisma/begin-with-first-statement');
const transactionStartFailed = Symbol.for('@prisma/transaction-start-failed');
const HOLD = { [beginWithFirstStatement]: true } as SqlTransactionOptions;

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
    'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the tests of a held BEGIN were skipped',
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

type Driver = SqlDriver<PostgresBinding>;
type Kind = 'pool' | 'client';

describe.runIf(admin !== undefined)('a BEGIN that waits for the first statement', () => {
  let tables = 0;
  let table = '';
  let proxy: RecordingProxy;
  const cleanups: (() => Promise<unknown>)[] = [];

  const ask = async (sql: string) => {
    if (admin === undefined) throw new Error('No PostgreSQL server');
    return (await admin.query(sql)).rows;
  };
  const stored = async () =>
    (await ask(`SELECT value FROM ${table} ORDER BY id`)).map((row) => row.value);
  const noOpenTransaction = () =>
    vi.waitFor(async () =>
      expect(
        await ask(
          `SELECT state FROM pg_stat_activity WHERE application_name = '${table}' AND state LIKE 'idle in transaction%'`,
        ),
      ).toEqual([]),
    );

  beforeEach(async () => {
    table = `held_begin_${process.pid}_${tables++}`;
    await ask(
      `CREATE TABLE ${table} (id serial PRIMARY KEY, value text CHECK (value <> 'refused'))`,
    );
    proxy = await startRecordingProxy(serverUrl);
  }, timeouts.databaseOperation);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    await proxy.close();
    await ask(`DROP TABLE ${table}`);
  }, timeouts.databaseOperation);

  afterAll(async () => {
    await admin?.end();
  }, timeouts.databaseOperation);

  function open(
    kind: Kind,
    options: {
      readonly config?: pg.PoolConfig;
      readonly cursor?: boolean;
      readonly joins?: boolean;
    } = {},
  ): Driver {
    const config = { connectionString: proxy.url, application_name: table, ...options.config };
    const driver = createBoundDriverFromBinding(
      kind === 'pool'
        ? { kind: 'pgPool', pool: new pg.Pool({ ...config, max: 1 }), ownedByDriver: true }
        : { kind: 'pgClient', client: new pg.Client(config), ownedByDriver: true },
      options.cursor ? { batchSize: 1 } : { disabled: true },
      { beginWithFirstStatement: options.joins ?? true },
    );
    cleanups.push(() => driver.close());
    return driver;
  }

  const insert = (value: unknown) => ({
    sql: `INSERT INTO ${table} (value) VALUES ($1)`,
    params: [value],
  });

  async function inTransaction(
    driver: Driver,
    work: (tx: SqlTransaction, connection: SqlConnection) => Promise<unknown>,
    options = HOLD,
  ): Promise<void> {
    const connection = await driver.acquireConnection();
    try {
      const tx = await connection.beginTransaction(options);
      try {
        await work(tx, connection);
      } catch (error) {
        await tx.rollback();
        throw error;
      }
      await tx.commit();
    } finally {
      await connection.release();
    }
  }

  /** The first transaction on a client finds out whether it passes our query objects on, so tests of a joined message come after one. */
  async function openAndLearn(...args: Parameters<typeof open>): Promise<Driver> {
    const driver = open(...args);
    await inTransaction(driver, async () => undefined);
    proxy.interfere();
    return driver;
  }

  describe.each(['pool', 'client'] as const)('on a %s', (kind) => {
    it(
      'goes separately in the first transaction of a client, and from then on with the first statement',
      async () => {
        const driver = open(kind);
        proxy.interfere();
        await inTransaction(driver, async (tx) => {
          await tx.execute(insert('one'));
        });
        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);

        proxy.interfere();
        await inTransaction(driver, async (tx) => {
          await tx.execute(insert('two'));
          await tx.execute(insert('three'));
        });

        expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['one', 'two', 'three']);
      },
      timeouts.databaseOperation,
    );

    it(
      'goes with a first statement that reads, and gives its rows',
      async () => {
        const driver = await openAndLearn(kind);
        await inTransaction(driver, async (tx) => {
          expect(await queryRows(tx, 'SELECT $1::int AS n, $2::text AS t', [1, 'a'])).toEqual([
            { n: '1', t: 'a' },
          ]);
        });

        expect(proxy.sent()).toEqual(['BEGIN+SELECT', 'COMMIT']);
      },
      timeouts.databaseOperation,
    );

    it(
      'carries the isolation level',
      async () => {
        const driver = await openAndLearn(kind);
        await inTransaction(
          driver,
          async (tx) => {
            expect(
              await queryRows(tx, 'SELECT current_setting($1) AS level', ['transaction_isolation']),
            ).toEqual([{ level: 'serializable' }]);
          },
          { ...HOLD, isolationLevel: 'Serializable' },
        );

        expect(proxy.sent()[0]).toBe('BEGIN+SELECT');
      },
      timeouts.databaseOperation,
    );

    it.each(['commit', 'rollback'] as const)(
      'is never sent when %s() comes before any statement',
      async (end) => {
        const driver = await openAndLearn(kind);
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        await tx[end]();
        await connection.release();
        expect(proxy.sent()).toEqual([]);

        await driver.execute(insert('later'));

        expect(await stored()).toEqual(['later']);
      },
      timeouts.databaseOperation,
    );

    it(
      'is not sent for the next holder of a connection released with it',
      async () => {
        const driver = await openAndLearn(kind);
        const connection = await driver.acquireConnection();
        await connection.beginTransaction(HOLD);
        await connection.release();

        await driver.execute(insert('later'));

        expect(proxy.sent()).toEqual(['INSERT']);
        expect(await stored()).toEqual(['later']);
      },
      timeouts.databaseOperation,
    );
  });

  describe('goes first, by itself, before', () => {
    const paths: Record<
      string,
      {
        readonly cursor?: boolean;
        readonly sent: string;
        readonly run: (tx: SqlTransaction, connection: SqlConnection) => Promise<unknown>;
      }
    > = {
      'a write that returns rows through a cursor': {
        cursor: true,
        sent: 'INSERT',
        run: (tx) => queryRows(tx, `INSERT INTO ${table} (value) VALUES ($1) RETURNING id`, ['a']),
      },
      'a write through a cursor on the connection': {
        cursor: true,
        sent: 'INSERT',
        run: (_, connection) =>
          queryRows(connection, `INSERT INTO ${table} (value) VALUES ($1) RETURNING id`, ['a']),
      },
      'a prepared statement': {
        sent: 'INSERT',
        run: (tx) => tx.execute({ ...insert('a'), preparedStatementHandle: preparedHandle() }),
      },
      'a statement without parameters': {
        sent: 'INSERT',
        run: (tx) => tx.execute({ sql: `INSERT INTO ${table} (value) VALUES ('a')` }),
      },
      'a savepoint': {
        sent: 'SAVEPOINT',
        run: async (tx) => (await tx.savepoint('sp_1')).execute(insert('a')),
      },
      'explain()': {
        sent: 'EXPLAIN+INSERT',
        run: (tx) => tx.explain?.(insert('a')) ?? Promise.reject(new Error('no explain')),
      },
    };

    it.each(Object.entries(paths))(
      '%s, and a failure after it undoes everything',
      async (_, { cursor = false, sent, run }) => {
        const driver = await openAndLearn('pool', { cursor });

        await expect(
          inTransaction(driver, async (tx, connection) => {
            await run(tx, connection);
            await tx.execute(insert('refused'));
          }),
        ).rejects.toMatchObject({ sqlState: '23514' });

        expect(proxy.sent().slice(0, 2)).toEqual(['BEGIN', sent]);
        expect(proxy.sent().at(-1)).toBe('ROLLBACK');
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );
  });

  it.each(['on the connection', 'on a direct driver'] as const)(
    'covers a statement sent %s and not on the transaction',
    async (where) => {
      const driver = await openAndLearn('client');

      await expect(
        inTransaction(driver, async (tx, connection) => {
          await (where === 'on the connection' ? connection : driver).execute(insert('a'));
          await tx.execute(insert('refused'));
        }),
      ).rejects.toMatchObject({ sqlState: '23514' });

      expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'INSERT', 'ROLLBACK']);
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );

  it(
    'goes once when two statements start together',
    async () => {
      const driver = await openAndLearn('pool');
      await inTransaction(driver, async (tx) => {
        await Promise.all([tx.execute(insert('a')), tx.execute(insert('b'))]);
      });

      expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'INSERT', 'COMMIT']);
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  it.each([
    ['the driver was created without the option', { joins: false }, HOLD],
    ['the caller did not ask for it', {}, {}],
  ])(
    'is sent by beginTransaction() when %s',
    async (_, options, start) => {
      const driver = await openAndLearn('pool', options);
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(start);
      expect(proxy.sent()).toEqual(['BEGIN']);
      await tx.rollback();
      await connection.release();
    },
    timeouts.databaseOperation,
  );

  it(
    'is sent by beginTransaction() on a client that is not one of our pg',
    async () => {
      const client = new pg.Client({ connectionString: proxy.url });
      await client.connect();
      cleanups.push(() => client.end());
      const standIn = {
        on: client.on.bind(client),
        query: client.query.bind(client),
        connect: async () => undefined,
        end: async () => undefined,
        _connected: true,
      };
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client: standIn as unknown as pg.Client, ownedByDriver: false },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      for (const value of ['a', 'b']) {
        proxy.interfere();
        await inTransaction(driver, (tx) => tx.execute(insert(value)));
        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
      }
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  describe.each(['pool', 'client'] as const)('when something fails, on a %s', (kind) => {
    const failures: Record<
      string,
      {
        readonly interference?: Interference;
        readonly value?: unknown;
        readonly config?: pg.PoolConfig;
        readonly error: Record<string, unknown>;
        readonly startFailed: boolean;
      }
    > = {
      'the server refuses the statement': {
        value: 'refused',
        error: { sqlState: '23514' },
        startFailed: false,
      },
      'pg cannot convert a parameter': {
        value: {
          toPostgres() {
            throw new Error('no conversion');
          },
        },
        error: { message: 'no conversion' },
        startFailed: false,
      },
      'query_timeout ends the wait, and the ROLLBACK is answered in time': {
        interference: { text: 'BEGIN', does: 'hold back', millis: 1200 },
        config: { query_timeout: 1000 },
        error: { message: 'Query read timeout' },
        startFailed: false,
      },
      'the server refuses the BEGIN': {
        interference: { text: 'BEGIN', does: 'garble', into: 'BEGUN' },
        error: { sqlState: '42601' },
        startFailed: true,
      },
      'the connection is lost before the server gets the message': {
        interference: { text: 'BEGIN', does: 'cut before the server gets it' },
        error: { name: 'SqlConnectionError' },
        startFailed: true,
      },
      'the connection is lost before the client gets the answer': {
        interference: { text: 'BEGIN', does: 'cut before the client gets the answer' },
        error: { name: 'SqlConnectionError' },
        startFailed: true,
      },
    };

    it.each(Object.entries(failures))(
      '%s',
      async (_, { interference, value = 'a', config, error, startFailed }) => {
        const driver = await openAndLearn(kind, config === undefined ? {} : { config });
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        proxy.interfere(interference);

        await expect(tx.execute(insert(value))).rejects.toMatchObject(error);

        expect(Reflect.get(tx, transactionStartFailed)).toBe(startFailed);
        if (startFailed) {
          const refused = { message: 'Postgres connection is no longer usable.' };
          await expect(tx.execute(insert('b'))).rejects.toMatchObject(refused);
          await expect(connection.execute(insert('b'))).rejects.toMatchObject(refused);
          await expect(tx.commit()).rejects.toMatchObject(refused);
          await connection.destroy();
        } else {
          await tx.rollback();
          await connection.release();
        }
        await noOpenTransaction();
        expect(await stored()).toEqual([]);

        const next = driver.execute(insert('next'));
        if (kind === 'client' && startFailed) {
          await expect(next).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        } else {
          await next;
          expect(await stored()).toEqual(['next']);
        }
      },
      timeouts.databaseOperation,
    );

    it(
      'the BEGIN goes separately before a cursor, and query_timeout ends the wait for it',
      async () => {
        const driver = await openAndLearn(kind, { cursor: true, config: { query_timeout: 300 } });
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });

        await expect(queryRows(tx, 'SELECT 1 AS n')).rejects.toThrow('Query read timeout');

        expect(Reflect.get(tx, transactionStartFailed)).toBe(true);
        await expect(tx.execute(insert('b'))).rejects.toMatchObject({
          code: 'DRIVER.NOT_CONNECTED',
        });
        await connection.release();
        await sleep(300);
        await noOpenTransaction();
        expect(proxy.sent()).toEqual(['BEGIN']);
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );
  });

  describe('when the query() of a client is replaced, as in a test', () => {
    const answers = async () => ({ command: 'INSERT', rowCount: 1, fields: [], rows: [] });

    it.each([
      ['has never connected', () => new pg.Client()],
      [
        'has connected',
        async () => {
          const client = new pg.Client({ connectionString: serverUrl });
          await client.connect();
          cleanups.push(() => client.end());
          return client;
        },
      ],
    ])(
      'and it answers with a promise and calls no callback, on a client that %s, the BEGIN goes separately',
      async (_, makeClient) => {
        const client = await makeClient();
        const query = vi.spyOn(client, 'query').mockImplementation(answers);
        const pool = Object.assign(new pg.Pool(), {
          connect: async () => Object.assign(client, { release() {} }),
        });
        const driver = createBoundDriverFromBinding(
          { kind: 'pgPool', pool, ownedByDriver: false },
          { disabled: true },
          { beginWithFirstStatement: true },
        );

        for (let round = 0; round < 2; round++) {
          await inTransaction(driver, (tx) => tx.execute(insert('a')));
        }

        const sent = query.mock.calls.map(([statement]) =>
          typeof statement === 'string' ? statement : Reflect.get(statement, 'text'),
        );
        const { sql } = insert('a');
        expect(sent.filter(Boolean)).toEqual(['BEGIN', sql, 'COMMIT', 'BEGIN', sql, 'COMMIT']);
      },
      timeouts.databaseOperation,
    );
  });

  describe("when the application put its own query() in the place of pg's", () => {
    type Query = (...args: unknown[]) => unknown;

    const wrappers: Record<string, (client: pg.Client, seen: unknown[]) => pg.Client> = {
      'a function on the client that copies the statement': (client, seen) => {
        const query = client.query.bind(client) as Query;
        return Object.assign(client, {
          query: (config: unknown, ...rest: unknown[]) => {
            seen.push(config);
            return typeof config === 'object'
              ? query({ ...config, query_timeout: 5000 }, ...rest)
              : query(config, ...rest);
          },
        });
      },
      'a function on the client that passes on one argument': (client, seen) => {
        const query = client.query.bind(client) as Query;
        return Object.assign(client, {
          query: (config: unknown) => {
            seen.push(config);
            return query(config);
          },
        });
      },
      'a Proxy around the client': (client, seen) =>
        new Proxy(client, {
          get(target, key) {
            const value = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            return key === 'query'
              ? (config: unknown) => {
                  seen.push(config);
                  return Reflect.apply(value, target, [config]);
                }
              : value.bind(target);
          },
        }),
    };

    const isOurQueryObject = (value: unknown) =>
      typeof value === 'object' && value !== null && 'submit' in value;

    async function runsTwice(client: pg.Client, seen: unknown[]): Promise<void> {
      const pool = Object.assign(new pg.Pool(), {
        connect: async () => Object.assign(client, { release() {} }),
      });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: false },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      proxy.interfere();
      for (const value of ['a', 'b']) {
        await inTransaction(driver, (tx) => tx.execute(insert(value)));
      }
      expect(proxy.sent().filter((words) => words !== 'SELECT')).toEqual([
        'BEGIN',
        'INSERT',
        'COMMIT',
        'BEGIN',
        'INSERT',
        'COMMIT',
      ]);
      expect(await stored()).toEqual(['a', 'b']);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.filter(isOurQueryObject)).toEqual([]);
    }

    it.each(Object.entries(wrappers))(
      'as %s, the BEGIN goes separately and the wrapper gets no query object of ours',
      async (_, wrapClient) => {
        const client = new pg.Client({ connectionString: proxy.url, application_name: table });
        await client.connect();
        cleanups.push(() => client.end());
        const seen: unknown[] = [];
        await runsTwice(wrapClient(client, seen), seen);
      },
      timeouts.databaseOperation,
    );

    it(
      'as a subclass, the BEGIN goes separately and the subclass gets no query object of ours',
      async () => {
        const seen: unknown[] = [];
        class OwnClient extends pg.Client {
          override query = ((config: unknown) => {
            seen.push(config);
            return Reflect.apply(pg.Client.prototype.query, this, [config]);
          }) as pg.Client['query'];
        }
        const client = new OwnClient({ connectionString: proxy.url, application_name: table });
        await client.connect();
        cleanups.push(() => client.end());
        await runsTwice(client, seen);
      },
      timeouts.databaseOperation,
    );
  });

  it.each(['pool', 'client'] as const)(
    'when query_timeout ends the wait for it and the server refuses it later, no further statement runs outside the transaction, on a %s',
    async (kind) => {
      const driver = await openAndLearn(kind, { config: { query_timeout: 1000 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'garble', into: 'BEGUN', millis: 1200 });

      await expect(tx.execute(insert('a'))).rejects.toThrow('Query read timeout');
      const refused = { code: 'DRIVER.NOT_CONNECTED' };
      await expect(tx.execute(insert('b'))).rejects.toMatchObject(refused);
      await expect(connection.execute(insert('c'))).rejects.toMatchObject(refused);
      await expect(tx.commit()).rejects.toMatchObject(refused);
      await tx.rollback();
      await connection.release();

      await driver.execute(insert('next'));
      expect(await stored()).toEqual(['next']);
    },
    timeouts.databaseOperation,
  );

  it(
    'a connection released without a rollback after such a timeout does not reach the next caller',
    async () => {
      const driver = await openAndLearn('pool', { config: { query_timeout: 300 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });
      await expect(tx.execute(insert('a'))).rejects.toThrow('Query read timeout');

      await connection.release();

      await driver.execute(insert('next'));
      expect(await stored()).toEqual(['next']);
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  it(
    'goes separately on a client that sends its statements in a pipeline, where pg refuses query objects',
    async () => {
      const client = new pg.Client({
        connectionString: proxy.url,
        application_name: table,
        pipeline: true,
      } as pg.ClientConfig);
      // A pg without the option ignores it and doesn't set the property.
      Object.assign(client, { pipeline: true });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: true },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      cleanups.push(() => driver.close());

      for (const value of ['a', 'b']) {
        proxy.interfere();
        await inTransaction(driver, (tx) => tx.execute(insert(value)));
        expect(proxy.sent().filter((words) => words !== 'SELECT')).toEqual([
          'BEGIN',
          'INSERT',
          'COMMIT',
        ]);
      }
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  describe('when an application gives up its client while the message with the BEGIN runs', () => {
    it.each(['with the first statement', 'by itself, before a statement without parameters'])(
      'and the BEGIN went %s, a ROLLBACK follows and a later write of the application is stored',
      async (how) => {
        const client = new pg.Client({ connectionString: proxy.url, application_name: table });
        cleanups.push(() => client.end());
        const driver = createBoundDriverFromBinding(
          { kind: 'pgClient', client, ownedByDriver: false },
          { disabled: true },
          { beginWithFirstStatement: true },
        );
        await inTransaction(driver, async () => undefined);
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 100 });
        const first = tx.execute(
          how === 'with the first statement'
            ? insert('lost')
            : { sql: `INSERT INTO ${table} (value) VALUES ('lost')` },
        );
        void first.catch(() => undefined);
        await vi.waitFor(() => expect(proxy.sent()).not.toEqual([]));

        await connection.destroy();
        await client.query(`INSERT INTO ${table} (value) VALUES ('kept')`);

        expect(await stored()).toEqual(['kept']);
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );
  });

  it.each(['pool', 'client'] as const)(
    'fails and closes the connection when the server does not confirm the BEGIN, and does not promise that nothing was stored, on a %s',
    async (kind) => {
      const driver = await openAndLearn(kind);
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
        message: expect.stringContaining('may have been stored'),
      });

      expect(Reflect.get(tx, transactionStartFailed)).toBe(true);
      await expect(tx.commit()).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
      await connection.destroy();
      await noOpenTransaction();
      if (kind === 'pool') await driver.execute(insert('next'));
      else {
        await expect(driver.execute(insert('next'))).rejects.toMatchObject({
          code: 'DRIVER.NOT_CONNECTED',
        });
      }
    },
    timeouts.databaseOperation,
  );

  describe('when a tracing library wraps query()', () => {
    const query = pg.Client.prototype.query;

    function wrap(change: (statement: object & { text: string }) => unknown): void {
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        const [first, ...rest] = args;
        const isObject = typeof first === 'object' && first !== null && 'text' in first;
        const statement = isObject ? change(first as object & { text: string }) : first;
        return Reflect.apply(query, this, [statement, ...rest]);
      } as typeof query);
    }

    const copy = (statement: object & { text: string }) => ({
      ...statement,
      text: `${statement.text} /*traced*/`,
    });

    it.each([
      [
        'copies objects without a name, as OpenTelemetry does',
        (statement: object & { text: string }) =>
          'name' in statement && statement.name !== undefined ? statement : copy(statement),
      ],
      [
        'redefines the text, as Datadog does',
        (statement: object & { text: string }) => {
          const text = `${statement.text} /*traced*/`;
          return Object.defineProperty(statement, 'text', { configurable: true, get: () => text });
        },
      ],
    ])(
      'and %s, the BEGIN still goes with the statement',
      async (_, change) => {
        wrap(change);
        const driver = await openAndLearn('pool');
        await inTransaction(driver, (tx) => tx.execute(insert('a')));

        expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );

    const bareCopy = (statement: object) => ({ ...statement });

    it.each([
      ['copies every object with a new text', copy],
      ['copies every object as it is', bareCopy],
      [
        'copies every object with Object.assign',
        (statement: object) => Object.assign({}, statement),
      ],
    ])(
      'and %s, the BEGIN always goes separately',
      async (_, change) => {
        wrap(change);
        const driver = open('pool');
        for (const value of ['a', 'b']) {
          proxy.interfere();
          await inTransaction(driver, (tx) => tx.execute(insert(value)));
          expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
        }
        expect(await stored()).toEqual(['a', 'b']);
      },
      timeouts.databaseOperation,
    );

    it.each([
      ['pool', 'with a new text', copy],
      ['client', 'with a new text', copy],
      ['pool', 'as it is', bareCopy],
      ['client', 'as it is', bareCopy],
    ] as const)(
      'on a %s, and starts to copy later, %s, one call fails, nothing is stored, and the BEGIN goes separately from then on',
      async (kind, _, change) => {
        let copies = false;
        wrap((statement) => (copies ? change(statement) : statement));
        const driver = await openAndLearn(kind);
        copies = true;

        await expect(
          inTransaction(driver, (tx) => tx.execute(insert('lost'))),
        ).rejects.toMatchObject({
          code: 'DRIVER.QUERY_COPIED',
          cause: { code: expect.stringMatching(/^(42P02|08P01)$/) },
        });
        expect(proxy.sent()).toEqual(['INSERT']);
        expect(await stored()).toEqual([]);

        proxy.interfere();
        await inTransaction(driver, (tx) => tx.execute(insert('a')));

        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );

    type Patch = (query: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown;
    const isConfig = (value: unknown): value is { text: string; values?: unknown[] } =>
      typeof value === 'object' && value !== null && 'text' in value;
    const isFunction = (value: unknown) => typeof value === 'function';

    /** Patches the class, and counts the query objects of the driver that the patch is given. */
    function patchClass(patch: Patch): { queryObjects: number } {
      const seen = { queryObjects: 0 };
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        const [first] = args;
        if (typeof first === 'object' && first !== null && 'submit' in first) seen.queryObjects++;
        return patch((...passed) => Reflect.apply(query, this, passed))(...args);
      } as typeof query);
      return seen;
    }

    const patchesOfPlainUse: Record<string, Patch> = {
      'chains .then() on the answer':
        (query) =>
        (...args) =>
          (query(...args) as Promise<unknown>).then((result) => result),
      'chains .catch() and .finally() on the answer':
        (query) =>
        (...args) =>
          (query(...args) as Promise<unknown>)
            .catch((error: unknown) => {
              throw error;
            })
            .finally(() => undefined),
      'awaits the answer and reads its rows':
        (query) =>
        async (...args) => {
          const result = (await query(...args)) as pg.QueryResult;
          return { ...result, rows: result.rows.slice() };
        },
      'reads the values':
        (query) =>
        (...args) => {
          const [first] = args;
          if (isConfig(first) && first.values !== undefined) first.values.map(String);
          return query(...args);
        },
      'counts the values without a check':
        (query) =>
        (...args) => {
          const [first] = args;
          if (typeof first === 'object') void (first as { values: unknown[] }).values.length;
          return query(...args);
        },
      'answers with a promise of its own callback':
        (query) =>
        (first, ...rest) =>
          new Promise((resolve, reject) => {
            query(
              first,
              ...rest.filter((arg) => !isFunction(arg)),
              (error: unknown, result: unknown) => (error ? reject(error) : resolve(result)),
            );
          }),
      'sends one statement after another': (() => {
        let last: Promise<unknown> = Promise.resolve();
        return (query) =>
          (...args) => {
            const answer = last.then(() => query(...args));
            last = answer.catch(() => undefined);
            return answer;
          };
      })(),
    };

    it.each(Object.entries(patchesOfPlainUse))(
      'and %s, the BEGIN still goes with the statement',
      async (_, patch) => {
        patchClass(patch);
        const driver = await openAndLearn('pool');
        await inTransaction(driver, (tx) => tx.execute(insert('a')));

        expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'COMMIT']);
        await expect(
          inTransaction(driver, (tx) => tx.execute(insert('refused'))),
        ).rejects.toMatchObject({ sqlState: '23514' });
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );

    const hasSubmit = (value: unknown) =>
      typeof value === 'object' && value !== null && 'submit' in value;

    const patchesThatStopObjects: Record<string, Patch> = {
      'freezes the object it is given':
        (query) =>
        (first, ...rest) =>
          query(isConfig(first) ? Object.freeze(first) : first, ...rest),
      'copies the text and the values':
        (query) =>
        (first, ...rest) =>
          query(isConfig(first) ? { text: first.text, values: first.values } : first, ...rest),
      'throws on an object it does not know':
        (query) =>
        (first, ...rest) => {
          if (hasSubmit(first)) throw new TypeError('what is this?');
          return query(first, ...rest);
        },
      'rejects an object it does not know':
        (query) =>
        async (first, ...rest) => {
          if (hasSubmit(first)) throw new TypeError('what is this?');
          return query(first, ...rest);
        },
      'throws once it has passed the object on':
        (query) =>
        (first, ...rest) => {
          const answer = query(first, ...rest);
          if (hasSubmit(first)) throw new TypeError('what is this?');
          return answer;
        },
      'rejects once the object has its answer':
        (query) =>
        async (first, ...rest) => {
          const result = await query(first, ...rest);
          if (hasSubmit(first)) throw new TypeError('what is this?');
          return result;
        },
    };

    it.each(
      Object.entries(patchesThatStopObjects).flatMap(
        ([name, patch]) =>
          [
            ['pool', name, patch],
            ['client', name, patch],
          ] as const,
      ),
    )(
      'on a %s, and %s, every write succeeds with a separate BEGIN, and only the first connection tries',
      async (kind, _, patch) => {
        const seen = patchClass(patch);
        for (const driver of [open(kind), open(kind)]) {
          for (const value of ['a', 'b']) {
            proxy.interfere();
            await inTransaction(driver, (tx) => tx.execute(insert(value)));
            expect(proxy.sent().slice(-3)).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
          }
        }

        expect(seen.queryObjects).toBe(1);
        expect(await stored()).toEqual(['a', 'b', 'a', 'b']);
      },
      timeouts.databaseOperation,
    );

    it(
      'and starts to copy the text and the values later, one call fails and says that its statement may be stored',
      async () => {
        let copies = false;
        const copying = patchesThatStopObjects['copies the text and the values'] as Patch;
        patchClass(
          (query) =>
            (...args) =>
              (copies ? copying(query) : query)(...args),
        );
        const driver = await openAndLearn('pool');
        copies = true;

        await expect(
          inTransaction(driver, (tx) =>
            expect(tx.execute(insert('alone'))).rejects.toMatchObject({
              code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
            }),
          ),
        ).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        expect(await stored()).toEqual(['alone']);

        proxy.interfere();
        await inTransaction(driver, (tx) => tx.execute(insert('a')));
        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['alone', 'a']);
      },
      timeouts.databaseOperation,
    );

    it.each(['pool', 'client'] as const)(
      'and does so only after a client was tried, on a %s, the client is tried again and no call fails',
      async (kind) => {
        const driver = await openAndLearn(kind);
        wrap(copy);

        for (const value of ['a', 'b']) {
          proxy.interfere();
          await inTransaction(driver, (tx) => tx.execute(insert(value)));
          expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
        }
        expect(await stored()).toEqual(['a', 'b']);
      },
      timeouts.databaseOperation,
    );

    it(
      'and waits for a query_timeout, the first BEGIN is not sent a second time',
      async () => {
        patchClass(patchesOfPlainUse['chains .then() on the answer'] as Patch);
        const driver = open('pool', { config: { query_timeout: 300 } });
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 600 });

        await expect(inTransaction(driver, (tx) => tx.execute(insert('a')))).rejects.toThrow(
          'Query read timeout',
        );
        expect(proxy.sent().filter((message) => message.startsWith('BEGIN'))).toEqual(['BEGIN']);
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );

    const passOneArgument = {
      'passes on one argument': function (this: pg.Client, config: unknown) {
        return Reflect.apply(query, this, [config]);
      },
      'passes on one argument from an async function': async function (
        this: pg.Client,
        config: unknown,
      ) {
        return await Reflect.apply(query, this, [config]);
      },
      'passes on a Proxy of the object': function (this: pg.Client, ...args: unknown[]) {
        const [config, ...rest] = args;
        const passed =
          typeof config === 'object' && config !== null ? new Proxy(config, {}) : config;
        return Reflect.apply(query, this, [passed, ...rest]);
      },
    };

    it.each(Object.entries(passOneArgument))(
      'and %s, the BEGIN still goes with the statement, and query_timeout ends the wait for it',
      async (_, wrapped) => {
        vi.spyOn(pg.Client.prototype, 'query').mockImplementation(wrapped as typeof query);
        const driver = await openAndLearn('pool', { config: { query_timeout: 1000 } });
        await inTransaction(driver, (tx) => tx.execute(insert('a')));
        expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['a']);

        await expect(
          inTransaction(driver, (tx) => tx.execute(insert('refused'))),
        ).rejects.toMatchObject({ sqlState: '23514' });

        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 1200 });
        await expect(inTransaction(driver, (tx) => tx.execute(insert('late')))).rejects.toThrow(
          'Query read timeout',
        );
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );

    it(
      'and passes on one argument, query_timeout ends the wait for the first BEGIN of a client',
      async () => {
        vi.spyOn(pg.Client.prototype, 'query').mockImplementation(
          passOneArgument['passes on one argument'] as typeof query,
        );
        const driver = open('pool', { config: { query_timeout: 300 } });
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 600 });

        await expect(inTransaction(driver, (tx) => tx.execute(insert('a')))).rejects.toThrow(
          'Query read timeout',
        );
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );

    it(
      'a statement that pg never sent, because the server ended the connection, is no copy',
      async () => {
        let ends = false;
        const shutdown = Object.assign(
          new pg.DatabaseError('terminating connection due to administrator command', 0, 'error'),
          { code: '57P01', severity: 'FATAL' },
        );
        vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
          this: pg.Client,
          ...args: unknown[]
        ) {
          if (!ends) return Reflect.apply(query, this, args);
          this.emit('end');
          return (args[1] as (error: Error) => void)(shutdown);
        } as unknown as typeof query);
        const driver = await openAndLearn('pool');
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        ends = true;

        await expect(tx.execute(insert('a'))).rejects.toMatchObject({
          name: 'SqlConnectionError',
          message: expect.stringContaining('terminating connection'),
        });

        expect(Reflect.get(tx, transactionStartFailed)).toBe(true);
        await connection.destroy();
      },
      timeouts.databaseOperation,
    );
  });
});
