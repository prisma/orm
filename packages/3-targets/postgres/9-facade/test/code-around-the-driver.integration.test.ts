import postgresDriver from '@internal/driver-postgres/runtime';
import type { SqlConnection, SqlQueryable } from '@internal/sql-relational-core/ast';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postgres, { type PostgresClient } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
type Db = PostgresClient<Contract>;
type User = { id: number; name: string };

const users = (on: Pick<Db, 'sql'>) =>
  on.sql.public.users
    .select('id', 'name')
    .orderBy((user) => user.id)
    .build();
const stored = [
  { id: 1, name: 'Ada' },
  { id: 2, name: 'Bob' },
];
const isRead = (statement: unknown) => /select.*\busers\b/i.test(JSON.stringify(statement ?? ''));

let database: Awaited<ReturnType<typeof createDevDatabase>>;
let pool: pg.Pool;

beforeAll(async () => {
  database = await createDevDatabase();
  pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
  await pool.query(
    'CREATE TABLE users (id INT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INT)',
  );
  await pool.query("INSERT INTO users VALUES (1, 'a', 'Ada'), (2, 'b', 'Bob')");
}, timeouts.spinUpPpgDev);

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await pool.end();
  await database.close();
}, timeouts.spinUpPpgDev);

const client = (options: { cursor?: { batchSize: number } } = {}) =>
  postgres({ contract, pg: pool, verifyContractSignature: false, ...options });

const readUsers = (db: Db): PromiseLike<User[]> =>
  db.orm.public.User.select('id', 'name')
    .orderBy((user) => user.id.asc())
    .all();

type Driver = ReturnType<typeof postgresDriver.create>;
type Watch = (request: unknown) => void;

function watchQueryOf<T extends SqlQueryable>(on: T, watch: Watch): T {
  const own = on.query.bind(on);
  const query: SqlQueryable['query'] = (request) => {
    watch(request.sql);
    return own(request);
  };
  return Object.assign(on, { query });
}

const waysToWatch: Record<string, (driver: Driver, watch: Watch) => Driver> = {
  'a spy': (driver, watch) => {
    const own = driver.query.bind(driver);
    vi.spyOn(driver, 'query').mockImplementation((request) => {
      watch(request.sql);
      return own(request);
    });
    return driver;
  },
  'a function set on it': watchQueryOf,
  'a Proxy': (driver, watch) =>
    new Proxy(driver, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (key === 'query') watch((args[0] as { sql: string }).sql);
          return value.apply(target, args);
        };
      },
    }),
};

// All of this worked on release 8.0, so it has to go on working: docs/oss/versioning.md, "What stays compatible".
describe('code around the query() of the driver', () => {
  it.each(Object.entries(waysToWatch))('sees every query: %s', async (_way, around) => {
    const seen: unknown[] = [];
    const create = postgresDriver.create.bind(postgresDriver);
    vi.spyOn(postgresDriver, 'create').mockImplementation((...args) =>
      around(create(...args), (sql) => seen.push(sql)),
    );
    const db = client();

    expect(await readUsers(db)).toEqual(stored);
    expect(await db.query(users(db))).toEqual(stored);
    expect(seen.filter(isRead)).toHaveLength(2);
  });

  it('sees every query of a connection', async () => {
    const seen: unknown[] = [];
    const create = postgresDriver.create.bind(postgresDriver);
    vi.spyOn(postgresDriver, 'create').mockImplementation((...args) => {
      const driver = create(...args);
      const acquire = driver.acquireConnection.bind(driver);
      return Object.assign(driver, {
        acquireConnection: async () => watchQueryOf(await acquire(), (sql) => seen.push(sql)),
      });
    });
    const db = client();
    const connection = await db.runtime().connection();

    expect(await connection.query(users(db))).toEqual(stored);
    await connection.release();
    expect(seen.filter(isRead)).toHaveLength(1);
  });

  describe('that reads a cursor of a held connection and fails', () => {
    const failure = new Error('cannot mask');
    /** Yields the rows through an iterator written by hand, which closes the cursor only in `return()`. */
    function failingAfter(rowsBefore: number, connection: SqlConnection): SqlConnection {
      const own = connection.query.bind(connection);
      let failed = false;
      const query: SqlQueryable['query'] = <Row>(request: Parameters<typeof own>[0]) => {
        const rows = own<Row>(request)[Symbol.asyncIterator]();
        if (failed) return { [Symbol.asyncIterator]: () => rows };
        failed = true;
        let read = 0;
        return {
          [Symbol.asyncIterator]: () => ({
            next: async () => {
              const result = await rows.next();
              if (read++ === rowsBefore) throw failure;
              return result;
            },
            return: async () => {
              await rows.return?.();
              return { done: true, value: undefined };
            },
          }),
        };
      };
      return Object.assign(connection, { query });
    }

    it.each([0, 1])('closes it, so that the next query runs: after %i rows', async (rowsBefore) => {
      const create = postgresDriver.create.bind(postgresDriver);
      vi.spyOn(postgresDriver, 'create').mockImplementation((...args) => {
        const driver = create(...args);
        const acquire = driver.acquireConnection.bind(driver);
        return Object.assign(driver, {
          acquireConnection: async () => failingAfter(rowsBefore, await acquire()),
        });
      });
      const db = client({ cursor: { batchSize: 1 } });
      const connection = await db.runtime().connection();

      await expect(connection.query(users(db))).rejects.toThrow(failure.message);
      expect(await connection.query(users(db))).toEqual(stored);
      await connection.release();
      expect(await db.query(users(db))).toEqual(stored);
    });
  });

  it('that gives up on a statement in a transaction, whose reader hears of it before the statement has ended', async () => {
    const timeout = new Error('took too long');
    let freeLock = () => {};
    const create = postgresDriver.create.bind(postgresDriver);
    vi.spyOn(postgresDriver, 'create').mockImplementation((...args) => {
      const driver = create(...args);
      const acquire = driver.acquireConnection.bind(driver);
      const acquireConnection = async () => {
        const connection = await acquire();
        const begin = connection.beginTransaction.bind(connection);
        const beginTransaction: typeof begin = async (...options) => {
          const transaction = await begin(...options);
          const locked = new Promise<void>((resolve) => {
            freeLock = resolve;
          });
          const query: SqlQueryable['query'] = () => ({
            [Symbol.asyncIterator]: () => ({
              next: () => Promise.reject(timeout),
              return: async () => {
                await locked;
                return { done: true, value: undefined };
              },
            }),
          });
          return Object.assign(transaction, { query });
        };
        return Object.assign(connection, { beginTransaction });
      };
      return Object.assign(driver, { acquireConnection });
    });

    const read = client().transaction(async (tx) => {
      try {
        return await tx.query(users(tx));
      } catch (error) {
        freeLock();
        return error;
      }
    });

    expect(await read).toBe(timeout);
  });

  it('changes the rows, for example to mask a value', async () => {
    const create = postgresDriver.create.bind(postgresDriver);
    vi.spyOn(postgresDriver, 'create').mockImplementation((...args) => {
      const driver = create(...args);
      const own = driver.query.bind(driver);
      async function* query(request: Parameters<typeof own>[0]): AsyncIterable<never> {
        for await (const row of own(request)) yield { ...row, name: '***' } as never;
      }
      return Object.assign(driver, { query });
    });

    expect(await readUsers(client())).toEqual([
      { id: 1, name: '***' },
      { id: 2, name: '***' },
    ]);
  });
});
