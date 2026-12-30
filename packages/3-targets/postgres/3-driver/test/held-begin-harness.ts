import type {
  PreparedStatementHandle,
  SqlConnection,
  SqlDriver,
  SqlTransaction,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import { type RecordingProxy, startRecordingProxy, timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding, type PostgresBinding } from '../src/postgres-driver';

export const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const beginWithFirstStatement = Symbol.for('@prisma/begin-with-first-statement');
export const heldBeginState = Symbol.for('@prisma/held-begin-state');
/** Asks the driver to hold the `BEGIN` back. */
export const HOLD = { [beginWithFirstStatement]: true } as SqlTransactionOptions;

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
/** The error that a connection gives once it can't be used any more, by what went wrong with the held `BEGIN`. */
export const refusals = {
  'begin failed': {
    code: 'DRIVER.NOT_CONNECTED',
    message: 'Postgres connection is no longer usable.',
    why: 'The BEGIN of the last transaction on this connection failed, so the transaction did not start, and nothing of it is stored.',
    nextActions: [TAKE_ANOTHER_CONNECTION],
  },
  'may hold transaction': {
    code: 'DRIVER.NOT_CONNECTED',
    message: 'Postgres connection is no longer usable.',
    why: 'The server did not confirm the start or the end of a transaction on this connection, so the transaction may still be open. If it was a COMMIT that got no answer, its work may be stored.',
    nextActions: [CHECK_WHAT_WAS_STORED, TAKE_ANOTHER_CONNECTION],
  },
  'unexpected answers': {
    code: 'DRIVER.NOT_CONNECTED',
    message: 'Postgres connection is no longer usable.',
    why: 'The driver got unexpected answers when it started the last transaction on this connection. The first statement of that transaction may have been stored, although the transaction failed.',
    nextActions: [CHECK_WHAT_WAS_STORED, TAKE_ANOTHER_CONNECTION],
  },
};

export function preparedHandle(): PreparedStatementHandle {
  let name: unknown;
  return {
    get: () => name,
    set: (value) => {
      name = value;
    },
  };
}

export type Driver = SqlDriver<PostgresBinding>;
type Kind = 'pool' | 'client';

export interface HeldBeginHarness {
  /** The table of the running test. */
  readonly table: string;
  /** Stands between the driver and PostgreSQL in the running test. */
  readonly proxy: RecordingProxy;
  /** Run after the test, the last one first. */
  readonly cleanups: (() => Promise<unknown>)[];
  /** Asks PostgreSQL directly, and not through the driver under test. */
  ask(sql: string): Promise<Record<string, unknown>[]>;
  stored(): Promise<unknown[]>;
  noOpenTransaction(): Promise<void>;
  open(
    kind: Kind,
    options?: {
      readonly config?: pg.PoolConfig;
      readonly cursor?: boolean;
      readonly allowBeginWithFirstStatement?: boolean;
    },
  ): Driver;
  insert(value: unknown): { sql: string; params: unknown[] };
  inTransaction(
    driver: Driver,
    work: (tx: SqlTransaction, connection: SqlConnection) => Promise<unknown>,
    options?: SqlTransactionOptions,
  ): Promise<void>;
}

/** Describes tests that run against PostgreSQL, each with a table and a proxy of its own. */
export function describeOnPostgres(title: string, tests: (t: HeldBeginHarness) => void): void {
  it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
    expect(
      admin,
      'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the tests of a held BEGIN were skipped',
    ).toBeDefined();
  });

  describe.runIf(admin !== undefined)(title, () => {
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
        readonly allowBeginWithFirstStatement?: boolean;
      } = {},
    ): Driver {
      const config = { connectionString: proxy.url, application_name: table, ...options.config };
      const driver = createBoundDriverFromBinding(
        kind === 'pool'
          ? { kind: 'pgPool', pool: new pg.Pool({ ...config, max: 1 }), ownedByDriver: true }
          : { kind: 'pgClient', client: new pg.Client(config), ownedByDriver: true },
        options.cursor ? { batchSize: 1 } : { disabled: true },
        { allowBeginWithFirstStatement: options.allowBeginWithFirstStatement ?? true },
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

    tests({
      get table() {
        return table;
      },
      get proxy() {
        return proxy;
      },
      cleanups,
      ask,
      stored,
      noOpenTransaction,
      open,
      insert,
      inTransaction,
    });
  });
}
