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

    it(
      'and copies every object, the BEGIN always goes separately',
      async () => {
        wrap(copy);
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

    it.each(['pool', 'client'] as const)(
      'and starts to copy later, one call fails, nothing is stored, and the BEGIN goes separately from then on, on a %s',
      async (kind) => {
        const driver = await openAndLearn(kind);
        wrap(copy);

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
  });
});
