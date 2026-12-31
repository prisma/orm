import type { SqlExecuteRequest, SqlQueryable } from '@internal/sql-relational-core/ast';
import { fetchWholeResult } from '@internal/sql-relational-core/family-wiring';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PostgresDriverCreateOptions } from '../src/exports/runtime';
import postgresRuntimeDriverDescriptor from '../src/exports/runtime';
import { preparedStatementHandle, queryRows, recordsOf } from './sql-queryable-test-utils';

/** Has pg give each value as the text that the server sent, as the driver does. */
const asText = { getTypeParser: () => (value: string) => value };

/** What a statement gives: its rows, or the message and the SQLSTATE of its error, which pg calls `code`. */
const outcome = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof Error)) return error;
    const { sqlState, code } = Object.assign({ sqlState: undefined, code: undefined }, error);
    return { message: error.message, sqlState: sqlState ?? code };
  }
};

/** The whole result, as the SQL runtime takes it. */
const all = async (queryable: SqlQueryable, request: SqlExecuteRequest) => {
  const answer = fetchWholeResult(queryable.query(request));
  if (answer === undefined)
    throw new Error(
      'Expected query() to give the whole result at once, but its rows come one by one',
    );
  return answer;
};

describe('the whole result of query()', { timeout: timeouts.databaseOperation }, () => {
  let database: DevDatabase;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function withDriver<T>(
    kind: 'pgClient' | 'pgPool',
    use: (
      driver: ReturnType<typeof postgresRuntimeDriverDescriptor.create>,
      pool: pg.Pool,
    ) => Promise<T>,
    options: PostgresDriverCreateOptions = { cursor: { disabled: true } },
    Client = pg.Client,
  ): Promise<T> {
    const { connectionString } = database;
    const pool = new pg.Pool({ connectionString, max: 1, Client });
    const driver = postgresRuntimeDriverDescriptor.create(options);
    await driver.connect(
      kind === 'pgPool'
        ? { kind, pool, ownedByDriver: false }
        : { kind, client: new pg.Client({ connectionString }), ownedByDriver: true },
    );
    try {
      return await use(driver, pool);
    } finally {
      await driver.close();
      await pool.end();
    }
  }

  describe.each(['pgClient', 'pgPool'] as const)('on a %s binding', (kind) => {
    it.each([
      ['values and nulls', "select 1::int4 as a, null as b, 'x'::text as c, '{1,2}'::int4[] as d"],
      ['several rows', 'select generate_series(1, 3)::int8 as id'],
      ['a column name that repeats', 'select 1 as id, 2 as other, 3 as id'],
      ['no row', 'select 1 as id where false'],
      ['names that are numbers', 'select 1 as "2", 2 as "1"'],
      ['bytes', "select '\\x0102'::bytea as a"],
      ['a statement without a result', 'set application_name = $$x$$'],
      ['an empty statement', ''],
      ['an error of the server', 'select 1 / 0'],
      ['a table that is missing', 'select * from missing'],
    ])('has the objects that pg makes, and so has a loop: %s', async (_name, sql) => {
      const [ofPg, looped, asAWhole] = await withDriver(kind, async (driver, pool) => [
        await outcome(async () => (await pool.query({ text: sql, types: asText })).rows),
        await outcome(() => queryRows(driver, sql)),
        await outcome(async () => recordsOf(await all(driver, { sql }))),
      ]);

      expect(asAWhole).toEqual(ofPg);
      expect(looped).toEqual(ofPg);
    });

    it('passes parameters', async () => {
      const request = { sql: 'select $1::text as a, $2::int4 as b', params: ['x', 2] };

      expect(await withDriver(kind, (driver) => all(driver, request))).toEqual({
        columns: ['a', 'b'],
        rows: [['x', '2']],
      });
    });

    it('gives the same bytes as query() on a client that reads binary', async () => {
      class BinaryClient extends pg.Client {
        constructor(config: pg.ClientConfig) {
          super(Object.assign({}, config, { binary: true }));
        }
      }
      const request = { sql: 'select convert_to($1::text, $$UTF8$$) as b', params: ['\\x4142'] };
      const expected = [{ b: Buffer.from('\\x4142') }];

      const read = await withDriver(
        'pgPool',
        async (driver) => [
          await queryRows(driver, request.sql, request.params),
          recordsOf(await all(driver, request)),
        ],
        { cursor: { disabled: true } },
        BinaryClient as typeof pg.Client,
      );

      expect(read).toEqual([expected, expected]);
    });

    it('works on a connection and in its transaction', async () => {
      const request = { sql: 'select 1 as id' };
      const answer = { columns: ['id'], rows: [['1']] };

      await withDriver(kind, async (driver) => {
        const connection = await driver.acquireConnection();
        try {
          expect(await all(connection, request)).toEqual(answer);
          const transaction = await connection.beginTransaction();
          try {
            expect(await all(transaction, request)).toEqual(answer);
            expect(await all(await transaction.savepoint('sp'), request)).toEqual(answer);
          } finally {
            await transaction.rollback();
          }
        } finally {
          await connection.release();
        }
      });
    });

    it('prepares the statement once, and again when the server has lost it', async () => {
      await withDriver(kind, async (driver) => {
        const connection = await driver.acquireConnection();
        try {
          const handle = preparedStatementHandle();
          const request = { sql: 'select 1 as id', preparedStatementHandle: handle };
          await all(connection, request);
          const name = handle.get();
          await all(connection, request);
          expect(handle.get()).toBe(name);

          await connection.execute({ sql: 'deallocate all' });

          expect(await all(connection, request)).toEqual({ columns: ['id'], rows: [['1']] });
          expect(handle.get()).not.toBe(name);
        } finally {
          await connection.release();
        }
      });
    });

    it('is not to be had when the driver uses a cursor, and asking for it sends nothing', async () => {
      const answers = await withDriver(
        kind,
        async (driver) => {
          const connection = await driver.acquireConnection();
          const request = { sql: 'this is not sql' };
          const declined = [driver, connection].map((on) => fetchWholeResult(on.query(request)));
          await connection.release();
          return declined;
        },
        { cursor: { batchSize: 1 } },
      );

      expect(answers).toEqual([undefined, undefined]);
    });
  });

  describe.each([
    ["pg's own client", (query: unknown) => query],
    [
      'a client with a wrapper',
      (query: unknown) =>
        (...args: unknown[]) =>
          (query as (...all: unknown[]) => unknown)(...args),
    ],
  ])('several statements in one text, on %s', (_client, around) => {
    const sql = 'create table if not exists twice (id int); insert into twice values (1), (2)';

    async function onPool<T>(use: (driver: SqlQueryable) => Promise<T>): Promise<T> {
      return withDriver('pgPool', async (driver, pool) => {
        pool.on('connect', (client) => {
          const query = client.query.bind(client);
          const wrapped = around(query);
          if (wrapped !== query) Object.assign(client, { query: wrapped });
        });
        await driver.execute({ sql: 'drop table if exists twice' });
        return use(driver);
      });
    }
    const stored = (driver: SqlQueryable) => queryRows(driver, 'select id from twice');

    it.each([
      ['query()', (driver: SqlQueryable) => queryRows(driver, sql)],
      ['the whole result', (driver: SqlQueryable) => all(driver, { sql })],
    ])('are run and then refused by %s, with an error that says both', async (_name, read) => {
      await onPool(async (driver) => {
        await expect(read(driver)).rejects.toMatchObject({
          code: 'DRIVER.MULTIPLE_STATEMENTS',
          category: 'DRIVER',
          message: expect.stringContaining('PostgreSQL has run them'),
          why: 'A query returns the rows of one statement, and its text holds several.',
          fix: expect.stringContaining('one statement'),
          nextActions: [{ kind: 'user-choice' }, { kind: 'edit-file' }],
          details: { results: 2 },
        });
        expect(await stored(driver)).toEqual([{ id: '1' }, { id: '2' }]);
      });
    });

    it('are run by execute(), which counts no rows for them', async () => {
      await onPool(async (driver) => {
        expect(await driver.execute({ sql })).toEqual({ affectedRows: 0 });
        expect(await stored(driver)).toEqual([{ id: '1' }, { id: '2' }]);
      });
    });
  });

  it('gives its connection back to the pool, also after an error', async () => {
    await withDriver('pgPool', async (driver, pool) => {
      await all(driver, { sql: 'select 1' });
      await all(driver, { sql: 'select 1 / 0' }).catch(() => undefined);

      expect({ total: pool.totalCount, idle: pool.idleCount }).toEqual({ total: 1, idle: 1 });
    });
  });

  it('is not to be had before the driver is connected, and reading the rows reports it', async () => {
    const rows = postgresRuntimeDriverDescriptor.create().query({ sql: 'select 1' });

    expect(fetchWholeResult(rows)).toBeUndefined();
    await expect(rows[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
    });
  });

  describe('gives rows as objects, as query() does, from', () => {
    const request = { sql: "select 1 as id, 'x' as name" };
    const answer = { columns: ['id', 'name'], rows: [{ id: '1', name: 'x' }] };

    it('a client with a function in the place of its query(), which gets objects too', async () => {
      const seen: unknown[] = [];
      const read = await withDriver('pgPool', async (driver, pool) => {
        pool.on('connect', (client) => {
          const query = client.query.bind(client);
          const watched = async (statement: string) => {
            const result = await query(statement);
            seen.push(...result.rows);
            return result;
          };
          Object.assign(client, { query: watched });
        });
        return all(driver, request);
      });

      expect({ read, seen }).toEqual({ read: answer, seen: answer.rows });
    });

    it('a client whose class extends the one of pg, with a query() of its own', async () => {
      const seen: unknown[] = [];
      class WatchedClient extends pg.Client {}
      Object.assign(WatchedClient.prototype, {
        async query(this: pg.Client, ...args: unknown[]) {
          const result = await Reflect.apply(pg.Client.prototype.query, this, args);
          seen.push(...result.rows);
          return result;
        },
      });
      const read = await withDriver(
        'pgPool',
        (driver) => all(driver, request),
        { cursor: { disabled: true } },
        WatchedClient,
      );

      expect({ read, seen }).toEqual({ read: answer, seen: answer.rows });
    });

    it('a stand-in for pg, also when its rows have different columns and it names none', async () => {
      const rows = [{ id: '1', name: null }, { name: 'x', id: '2' }, { id: '3' }];
      const client = Object.assign(new pg.Client(), {
        release() {},
        query: async ({ text }: { text: string }) => ({ rows: text === '' ? [] : rows }),
      });
      const pool = Object.assign(new pg.Pool(), { connect: async () => client });
      const driver = postgresRuntimeDriverDescriptor.create({ cursor: { disabled: true } });
      await driver.connect({ kind: 'pgPool', pool, ownedByDriver: false });

      expect(await all(driver, request)).toEqual({ columns: [], rows });
    });
  });
});
