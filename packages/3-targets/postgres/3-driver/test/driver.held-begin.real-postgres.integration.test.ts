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
import { queryRows, timedOut } from './sql-queryable-test-utils';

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

const CHECK_WHAT_WAS_STORED = {
  kind: 'user-choice',
  label:
    'If the last transaction on the connection wrote something, wait until the server has finished it, and check what was stored, before you run its work again.',
};
const TAKE_ANOTHER_CONNECTION = {
  kind: 'user-choice',
  label:
    'Release this connection if you took it yourself, and start again on another one. When the client has only one connection, create a new client.',
};
/** What a connection says that takes no more statements, for each reason that a held `BEGIN` can have. */
const refusals = {
  'not started': {
    code: 'DRIVER.NOT_CONNECTED',
    message: 'Postgres connection is no longer usable.',
    why: 'The BEGIN of the last transaction on this connection failed, so the transaction did not start, and nothing of it is stored.',
    nextActions: [TAKE_ANOTHER_CONNECTION],
  },
  unanswered: {
    code: 'DRIVER.NOT_CONNECTED',
    message: 'Postgres connection is no longer usable.',
    why: 'The server did not confirm the start or the end of a transaction on this connection, so the transaction may still be open. If it was a COMMIT that got no answer, its work may be stored.',
    nextActions: [CHECK_WHAT_WAS_STORED, TAKE_ANOTHER_CONNECTION],
  },
  unconfirmed: {
    code: 'DRIVER.NOT_CONNECTED',
    message: 'Postgres connection is no longer usable.',
    why: 'The start of the last transaction on this connection was not confirmed as it should be, so its first statement may be stored without the others.',
    nextActions: [CHECK_WHAT_WAS_STORED, TAKE_ANOTHER_CONNECTION],
  },
};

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

  describe.each(['pool', 'client'] as const)('on a %s', (kind) => {
    it(
      'goes with the first statement, in the first transaction of a client and in later ones',
      async () => {
        const driver = open(kind);
        await inTransaction(driver, async (tx) => {
          await tx.execute(insert('one'));
        });
        await inTransaction(driver, async (tx) => {
          await tx.execute(insert('two'));
          await tx.execute(insert('three'));
        });

        expect(
          proxy.sent(),
          'The BEGIN went separately. If pg has changed its query() method, change hasPatchedQuery to match.',
        ).toEqual(['BEGIN+INSERT', 'COMMIT', 'BEGIN+INSERT', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['one', 'two', 'three']);
      },
      timeouts.databaseOperation,
    );

    it(
      'goes with a first statement that reads, and gives its rows',
      async () => {
        const driver = open(kind);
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
        const driver = open(kind);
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
        const driver = open(kind);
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
        const driver = open(kind);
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

  it(
    'leaves no open transaction behind on a direct driver whose connection is released before the first statement',
    async () => {
      const driver = open('client', { cursor: true });
      const connection = await driver.acquireConnection();
      await connection.beginTransaction(HOLD);
      await connection.release();

      await queryRows(driver, 'SELECT $1::int AS n', [1]);

      expect(proxy.sent()).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    },
    timeouts.databaseOperation,
  );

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
        const driver = open('pool', { cursor });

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
      const driver = open('client');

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

  it.each([
    ['released', false],
    ['ended', true],
  ] as const)(
    'is not left out of a transaction that is used after it was %s before its first statement',
    async (_, ends) => {
      const driver = open('pool');
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      if (ends) await tx.commit();
      else await connection.release();
      const refused = {
        code: 'DRIVER.NOT_CONNECTED',
        message: 'The transaction can no longer be used.',
        why: 'It was ended, or its connection was released, before its first statement. Its BEGIN was never sent, so a statement would run outside the transaction. Nothing of it is stored.',
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Begin a new transaction, and end it before you release its connection.',
          },
        ],
      };

      await expect(tx.execute(insert('a'))).rejects.toMatchObject(refused);
      await expect(queryRows(tx, 'SELECT 1 AS n')).rejects.toMatchObject(refused);
      await expect(tx.savepoint('sp')).rejects.toMatchObject(refused);
      await tx.rollback();

      expect(proxy.sent()).toEqual([]);
      if (ends) await connection.release();
      await driver.execute(insert('next'));
      expect(await stored()).toEqual(['next']);
    },
    timeouts.databaseOperation,
  );

  it(
    'is not replaced by the BEGIN of a second transaction on the same connection',
    async () => {
      const driver = open('pool');
      const connection = await driver.acquireConnection();
      const first = await connection.beginTransaction(HOLD);
      await connection.beginTransaction(HOLD);

      await first.execute(insert('a'));
      await first.commit();
      await connection.release();

      expect(proxy.sent()).toEqual(['BEGIN', 'BEGIN', 'INSERT', 'COMMIT']);
      expect(await stored()).toEqual(['a']);
    },
    timeouts.databaseOperation,
  );

  it(
    'goes once when two statements start together',
    async () => {
      const driver = open('pool');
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
      const driver = open('pool', options);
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
        error: timedOut,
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
        const driver = open(kind, config === undefined ? {} : { config });
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        proxy.interfere(interference);

        await expect(tx.execute(insert(value))).rejects.toMatchObject(error);

        expect(Reflect.get(tx, transactionStartFailed)).toBe(startFailed);
        if (startFailed) {
          const refused = refusals['not started'];
          // On a lost connection, a statement gets the error of the connection, with the refusal as its cause.
          const refusedStatement =
            error['name'] === 'SqlConnectionError'
              ? { name: 'SqlConnectionError', message: refused.message, cause: refused }
              : refused;
          await expect(tx.execute(insert('b'))).rejects.toMatchObject(refusedStatement);
          await expect(connection.execute(insert('b'))).rejects.toMatchObject(refusedStatement);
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
        const driver = open(kind, { cursor: true, config: { query_timeout: 300 } });
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });

        await expect(queryRows(tx, 'SELECT 1 AS n')).rejects.toMatchObject(timedOut);

        expect(Reflect.get(tx, transactionStartFailed)).toBe(true);
        await expect(tx.execute(insert('b'))).rejects.toMatchObject(refusals.unanswered);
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

  it(
    'goes with a first statement whose rows nobody reads, also on a client that reads through cursors',
    async () => {
      await inTransaction(open('pool', { cursor: true }), (tx) => tx.execute(insert('a')));

      expect(proxy.sent()).toEqual(['BEGIN+INSERT', 'COMMIT']);
      expect(await stored()).toEqual(['a']);
    },
    timeouts.databaseOperation,
  );

  it(
    "goes separately when each client of a pool gets a query() of its own in the pool's connect event",
    async () => {
      const pool = new pg.Pool({
        connectionString: proxy.url,
        application_name: table,
        max: 1,
      });
      pool.on('connect', (client) => {
        client.query = client.query.bind(client);
      });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: true },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      cleanups.push(() => driver.close());
      await inTransaction(driver, (tx) => tx.execute(insert('a')));

      expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
    },
    timeouts.databaseOperation,
  );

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
      const driver = open(kind, { config: { query_timeout: 1000 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'garble', into: 'BEGUN', millis: 1200 });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject(timedOut);
      const refused = refusals.unanswered;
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

  it.each(['pool', 'client'] as const)(
    'counts as a failed start when neither it nor the ROLLBACK after it is answered in time, on a %s',
    async (kind) => {
      const driver = open(kind, { config: { query_timeout: 200 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 700 });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject(timedOut);
      expect(Reflect.get(tx, transactionStartFailed)).toBe(false);
      await expect(tx.rollback()).rejects.toMatchObject(timedOut);

      expect(Reflect.get(tx, transactionStartFailed)).toBe(true);
      await expect(tx.execute(insert('b'))).rejects.toMatchObject(refusals.unanswered);
      await connection.release();
      await sleep(600);
      await noOpenTransaction();
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );

  it(
    'a connection released without a rollback after such a timeout does not reach the next caller',
    async () => {
      const driver = open('pool', { config: { query_timeout: 300 } });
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

  describe('on a client that the application supplied', () => {
    async function supplied(config: pg.ClientConfig = {}) {
      const client = new pg.Client({
        connectionString: proxy.url,
        application_name: table,
        ...config,
      });
      await client.connect();
      cleanups.push(() => client.end().catch(() => undefined));
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      return { client, connection, tx: await connection.beginTransaction(HOLD) };
    }

    const storesWritesOfTheApplication = async (client: pg.Client) => {
      await client.query({
        text: `INSERT INTO ${table} (value) VALUES ('by the application')`,
        query_timeout: timeouts.databaseOperation,
      } as pg.QueryConfig);
      expect(await stored()).toEqual(['by the application']);
      await noOpenTransaction();
    };

    it.each([
      ['together with the first statement', 'BEGIN+INSERT'],
      ['by itself, before a statement without parameters', 'BEGIN'],
    ])(
      'a BEGIN that went %s and timed out after destroy() leaves no transaction open',
      async (how, sent) => {
        const { client, connection, tx } = await supplied({ query_timeout: 200 });
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });
        const first = tx
          .execute(
            how.startsWith('together')
              ? insert('lost')
              : { sql: `INSERT INTO ${table} (value) VALUES ('lost')` },
          )
          .catch((error: unknown) => error);
        await vi.waitFor(() => expect(proxy.sent()).toEqual([sent]));

        await connection.destroy();

        const refused = await first;
        expect(refused).toMatchObject({ name: 'SqlConnectionError' });
        expect(refused).not.toHaveProperty('code');
        await sleep(400);
        await storesWritesOfTheApplication(client);
      },
      timeouts.databaseOperation,
    );

    it(
      'destroy() resolves while the message with the BEGIN has no answer and no time limit',
      async () => {
        const { client, connection, tx } = await supplied();
        proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 600 });
        const first = tx.execute(insert('lost')).catch(() => 'rejected');
        await vi.waitFor(() => expect(proxy.sent()).toEqual(['BEGIN+INSERT']));

        const destroyed = connection.destroy().then(() => 'destroyed');

        expect(await Promise.race([destroyed, first.then(() => 'answered')])).toBe('destroyed');
        await storesWritesOfTheApplication(client);
      },
      timeouts.databaseOperation,
    );

    it.each(['BEGIN', 'INSERT', 'ROLLBACK'])(
      'a query() that throws at once for %s rejects the statement and lets destroy() resolve',
      async (refusedText) => {
        const { client, connection, tx } = await supplied();
        const query = client.query.bind(client);
        const failure = new Error('thrown at once');
        const textOf = (config: unknown) =>
          typeof config === 'object' && config !== null && 'text' in config ? config.text : config;
        Object.assign(client, {
          query: (config: string) => {
            if (String(textOf(config)).startsWith(refusedText)) throw failure;
            return query(config);
          },
        });

        const first = tx.execute(insert('lost'));
        if (refusedText === 'ROLLBACK') {
          await first;
          await expect(tx.rollback()).rejects.toBe(failure);
        } else await expect(first).rejects.toBe(failure);
        await expect(connection.destroy()).resolves.toBeUndefined();

        Reflect.deleteProperty(client, 'query');
        if (refusedText === 'ROLLBACK') await client.query('ROLLBACK');
        await storesWritesOfTheApplication(client);
      },
      timeouts.databaseOperation,
    );
  });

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
      const driver = open(kind);
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
        why: expect.stringContaining('A connection pooler that drops an answer'),
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'If the statement writes or commits, wait until the server has finished it, and check what was stored, before you run the work again.',
          },
          { kind: 'edit-file', label: expect.stringContaining('client.query.bind(client)') },
        ],
        message: expect.stringContaining('may have been stored'),
      });

      expect(Reflect.get(tx, transactionStartFailed)).toBe('unconfirmed');
      await expect(tx.commit()).rejects.toMatchObject(refusals.unconfirmed);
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

  describe('when the server does not confirm the BEGIN, and query_timeout passes', () => {
    async function begin() {
      const client = new pg.Client({
        connectionString: proxy.url,
        application_name: table,
        query_timeout: 300,
      });
      cleanups.push(() => client.end().catch(() => undefined));
      await client.connect();
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });
      return { client, connection, tx };
    }

    it(
      'before the answer to the statement, the rollback fails and does not promise that nothing was stored',
      async () => {
        const { client, connection, tx } = await begin();

        await expect(
          tx.execute({
            sql: `INSERT INTO ${table} (value) SELECT $1 FROM pg_sleep(0.45)`,
            params: ['a'],
          }),
        ).rejects.toMatchObject({ code: 'DRIVER.QUERY_TIMEOUT' });
        await expect(tx.rollback()).rejects.toMatchObject({
          code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
        });

        expect(Reflect.get(tx, transactionStartFailed)).toBe('unconfirmed');
        await connection.destroy();
        await expect(client.query('SELECT 1 AS one')).rejects.toThrow();
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );

    it(
      'after the answer to the statement and before the end of the message, the write fails and the connection is closed',
      async () => {
        const { client, connection, tx } = await begin();
        const events: { emit(event: string, ...args: unknown[]): boolean } = Reflect.get(
          client,
          'connection',
        );
        const emit = events.emit.bind(events);
        events.emit = (event, ...args) => event === 'readyForQuery' || emit(event, ...args);

        await expect(tx.execute(insert('a'))).rejects.toMatchObject({
          code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
          cause: { message: 'Query read timeout' },
        });

        expect(Reflect.get(tx, transactionStartFailed)).toBe('unconfirmed');
        await connection.destroy();
        await expect(client.query('SELECT 1 AS one')).rejects.toThrow();
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );
  });

  it(
    'says so also when the connection it closes ends before the error reaches the caller',
    async () => {
      const client = new pg.Client({ connectionString: proxy.url, application_name: table });
      cleanups.push(() => client.end().catch(() => undefined));
      await client.connect();
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });
      const stream: { destroy(): unknown } = Reflect.get(client, 'connection').stream;
      const destroy = stream.destroy.bind(stream);
      stream.destroy = () => {
        client.emit('end');
        return destroy();
      };

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
      });
      expect(Reflect.get(tx, transactionStartFailed)).toBe('unconfirmed');
      await connection.destroy();
    },
    timeouts.databaseOperation,
  );

  it(
    'closes a client the application supplied when the server does not confirm the BEGIN',
    async () => {
      const client = new pg.Client({ connectionString: proxy.url, application_name: table });
      cleanups.push(() => client.end().catch(() => undefined));
      await client.connect();
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
        message: expect.stringContaining('closed the connection'),
      });
      await connection.destroy();
      await driver.close();

      await expect(client.query('SELECT 1 AS one')).rejects.toThrow();
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  describe("without pg's query class", () => {
    const queryClass = Reflect.get(pg.Client, 'Query');
    afterEach(() => {
      Reflect.set(pg.Client, 'Query', queryClass);
    });

    it(
      'the BEGIN goes separately',
      async () => {
        const driver = open('pool');
        Reflect.deleteProperty(pg.Client, 'Query');
        await inTransaction(driver, (tx) => tx.execute(insert('a')));

        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );
  });

  describe('with a later version of pg', () => {
    const config = () => ({ connectionString: proxy.url, application_name: table });

    function withConnections(change: (connection: pg.Connection) => void): Driver {
      const pool = new pg.Pool({ ...config(), max: 1 });
      pool.on('connect', (client) => {
        change(Reflect.get(client, 'connection'));
      });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: true },
        { disabled: true },
        { beginWithFirstStatement: true },
      );
      cleanups.push(() => driver.close());
      return driver;
    }

    function sendsTheTwoApart(connection: pg.Connection): void {
      const execute = connection.execute.bind(connection);
      let first = true;
      connection.execute = (config, more) => {
        execute(config, more);
        if (first && more) {
          first = false;
          connection.sync();
        }
      };
    }

    it(
      'that lacks a method the message needs, the BEGIN goes separately',
      async () => {
        let hidden = false;
        const driver = withConnections((connection) => {
          const execute = connection.execute;
          Object.defineProperty(connection, 'execute', {
            configurable: true,
            get: () => (hidden ? undefined : execute),
          });
        });
        const connection = await driver.acquireConnection();
        hidden = true;
        const tx = await connection.beginTransaction(HOLD);
        hidden = false;
        await tx.execute(insert('a'));
        await tx.commit();
        await connection.release();

        expect(proxy.sent().filter((words) => words !== 'SELECT')).toEqual([
          'BEGIN',
          'INSERT',
          'COMMIT',
        ]);
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );

    it(
      'that sends the two apart, the write fails and the connection is closed, because each later answer would go to the wrong statement',
      async () => {
        const driver = withConnections(sendsTheTwoApart);
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);

        await expect(tx.execute(insert('a'))).rejects.toMatchObject({
          code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
          message: expect.stringContaining('without an answer to the statement'),
        });

        await expect(tx.commit()).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        await connection.destroy();
        await noOpenTransaction();
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );

    it(
      'that sends the two apart, a client the application supplied is closed too, so its next query fails instead of getting the answer to another statement',
      async () => {
        const client = new pg.Client(config());
        cleanups.push(() => client.end().catch(() => undefined));
        sendsTheTwoApart(Reflect.get(client, 'connection'));
        await client.connect();
        const driver = createBoundDriverFromBinding(
          { kind: 'pgClient', client, ownedByDriver: false },
          { disabled: true },
          { beginWithFirstStatement: true },
        );
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);

        await expect(tx.execute(insert('a'))).rejects.toMatchObject({
          code: 'DRIVER.TRANSACTION_START_UNCONFIRMED',
        });
        await connection.destroy();
        await driver.close();

        await expect(client.query('SELECT 1 AS one')).rejects.toThrow();
        await noOpenTransaction();
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );
  });

  describe("when somebody patched query() on pg's class, the BEGIN goes separately and every write is stored whole", () => {
    const query = pg.Client.prototype.query;
    type Query = (...args: unknown[]) => unknown;
    type Patch = (query: Query) => Query;
    interface Config {
      text: string;
      name?: string;
      values?: unknown[];
    }
    const isConfig = (value: unknown): value is Config =>
      typeof value === 'object' && value !== null && 'text' in value;
    const isQueryObject = (value: unknown) =>
      typeof value === 'object' && value !== null && 'submit' in value;

    const changesConfig =
      (change: (config: Config) => unknown): Patch =>
      (query) =>
      (first, ...rest) =>
        query(isConfig(first) ? change(first) : first, ...rest);
    const rebuilds = ({ text, values }: Config) => ({ text, values: values?.map((each) => each) });

    const patches: Record<string, Patch> = {
      'passes everything on':
        (query) =>
        (...args) =>
          query(...args),
      'rebuilds only queries with parameters': changesConfig((config) =>
        (config.values?.length ?? 0) > 0 ? rebuilds(config) : config,
      ),
      'rebuilds only an INSERT': changesConfig((config) =>
        config.text.startsWith('INSERT') ? rebuilds(config) : config,
      ),
      'copies the text and the values': changesConfig(rebuilds),
      'copies every object': changesConfig((config) => ({ ...config })),
      'copies objects without a name and adds a comment, as OpenTelemetry does': changesConfig(
        (config) =>
          config.name === undefined ? { ...config, text: `${config.text} /*traced*/` } : config,
      ),
      'redefines the text, as Datadog does': changesConfig((config) => {
        const text = `${config.text} /*traced*/`;
        return Object.defineProperty(config, 'text', { configurable: true, get: () => text });
      }),
      'freezes the object': changesConfig((config) => Object.freeze(config)),
      'passes on a Proxy of the object': changesConfig((config) => new Proxy(config, {})),
      'counts the values without a check': changesConfig((config) => {
        void (config as { values: unknown[] }).values.length;
        return config;
      }),
      'chains .then() on the answer':
        (query) =>
        (...args) =>
          (query(...args) as Promise<unknown>).then((result) => result),
      'awaits the answer and reads its rows':
        (query) =>
        async (...args) => {
          const result = (await query(...args)) as pg.QueryResult;
          return { ...result, rows: result.rows.slice() };
        },
      'answers with a promise of its own callback':
        (query) =>
        (first, ...rest) =>
          new Promise((resolve, reject) => {
            const values = rest.filter((arg) => typeof arg !== 'function');
            query(first, ...values, (error: unknown, result: unknown) =>
              error ? reject(error) : resolve(result),
            );
          }),
      'passes on one argument': (query) => (config) => query(config),
      'throws on a query object':
        (query) =>
        (first, ...rest) => {
          if (isQueryObject(first)) throw new TypeError('what is this?');
          return query(first, ...rest);
        },
      'rejects once a query object has its answer':
        (query) =>
        async (first, ...rest) => {
          const result = await query(first, ...rest);
          if (isQueryObject(first)) throw new TypeError('what is this?');
          return result;
        },
    };

    function patchClass(patch: Patch): void {
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        return patch((...passed) => Reflect.apply(query, this, passed))(...args);
      } as typeof query);
    }

    async function writesWhole(driver: Driver): Promise<void> {
      proxy.interfere();
      await inTransaction(driver, async (tx) => {
        await tx.execute(insert('order'));
        await tx.execute(insert('item'));
      });
      expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'COMMIT']);
      await expect(
        inTransaction(driver, async (tx) => {
          await tx.execute(insert('order without an item'));
          await tx.execute(insert('refused'));
        }),
      ).rejects.toMatchObject({ sqlState: '23514' });
    }

    it.each(
      Object.entries(patches).flatMap(
        ([name, patch]) =>
          [
            ['pool', name, patch],
            ['client', name, patch],
          ] as const,
      ),
    )(
      'on a %s, with a patch that %s, from the start and when it comes later',
      async (kind, _, patch) => {
        patchClass(patch);
        await writesWhole(open(kind));
        vi.restoreAllMocks();

        const driver = open(kind);
        await inTransaction(driver, (tx) => tx.execute(insert('unpatched')));
        expect(proxy.sent().slice(-2)).toEqual(['BEGIN+INSERT', 'COMMIT']);
        patchClass(patch);
        await writesWhole(driver);

        expect(await stored()).toEqual(['order', 'item', 'unpatched', 'order', 'item']);
      },
      timeouts.databaseOperation,
    );

    it(
      'also with a patch that comes between beginTransaction() and the first statement',
      async () => {
        const driver = open('pool');
        await inTransaction(driver, async (tx) => {
          patchClass(patches['rebuilds only queries with parameters'] as Patch);
          await tx.execute(insert('order'));
          await tx.execute(insert('item'));
        });

        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['order', 'item']);
      },
      timeouts.databaseOperation,
    );
  });

  describe("when a patch of pg's class rejects the BEGIN and still passes it on later", () => {
    const query = pg.Client.prototype.query;

    function rejectAndPassOnLater(): Promise<unknown>[] {
      const late: Promise<unknown>[] = [];
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        if (args[0] !== 'BEGIN') return Reflect.apply(query, this, args);
        const passOn = () => Reflect.apply(query, this, args) as Promise<unknown>;
        late.push(
          sleep(50)
            .then(passOn)
            .catch(() => undefined),
        );
        return Promise.reject(new Error('gave up'));
      } as typeof query);
      return late;
    }

    it.each([
      ['pool', HOLD],
      ['pool', {}],
      ['client', HOLD],
      ['client', {}],
    ] as const)(
      'the connection is closed and no later write is lost, on a %s, with %o',
      async (kind, start) => {
        const late = rejectAndPassOnLater();
        const driver = open(kind);

        await expect(inTransaction(driver, (tx) => tx.execute(insert('a')), start)).rejects.toThrow(
          'gave up',
        );
        await Promise.all(late);

        const later = driver.execute(insert('later'));
        if (kind === 'pool') await later;
        else await expect(later).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        expect(await stored()).toEqual(kind === 'pool' ? ['later'] : []);
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );
  });

  it(
    'a statement that pg never sent, because the server ended the connection, fails the start',
    async () => {
      const driver = open('pool');
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      await ask(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = '${table}'`,
      );

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({ name: 'SqlConnectionError' });

      expect(Reflect.get(tx, transactionStartFailed)).toBe(true);
      await connection.destroy();
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );
});
