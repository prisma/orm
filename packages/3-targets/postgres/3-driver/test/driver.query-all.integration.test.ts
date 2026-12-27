import type { SqlExecuteRequest, SqlQueryable } from '@internal/sql-relational-core/ast';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PostgresDriverCreateOptions } from '../src/exports/runtime';
import postgresRuntimeDriverDescriptor from '../src/exports/runtime';
import { preparedStatementHandle, queryRows, recordsOf } from './sql-queryable-test-utils';

const outcome = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof Error)) return error;
    const { sqlState, code } = Object.assign({ sqlState: undefined, code: undefined }, error);
    return { name: error.name, message: error.message, sqlState, code };
  }
};

const all = async (queryable: SqlQueryable, request: SqlExecuteRequest) => {
  const answer = queryable.queryAll?.(request);
  if (answer === undefined) throw new Error('queryAll() declined');
  return answer;
};

describe('queryAll()', { timeout: timeouts.databaseOperation }, () => {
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
  ): Promise<T> {
    const { connectionString } = database;
    const pool = new pg.Pool({ connectionString, max: 1 });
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
      ['a statement without a result', 'set application_name = $$x$$'],
      ['an empty statement', ''],
      ['an error of the server', 'select 1 / 0'],
      ['a table that is missing', 'select * from missing'],
    ])('gives what query() gives: %s', async (_name, sql) => {
      const [fromQuery, fromQueryAll] = await withDriver(kind, async (driver) => [
        await outcome(() => queryRows(driver, sql)),
        await outcome(async () => recordsOf(await all(driver, { sql }))),
      ]);

      expect(fromQueryAll).toEqual(fromQuery);
    });

    it('passes parameters', async () => {
      const request = { sql: 'select $1::text as a, $2::int4 as b', params: ['x', 2] };

      expect(await withDriver(kind, (driver) => all(driver, request))).toEqual({
        columns: ['a', 'b'],
        rows: [['x', '2']],
      });
    });

    it('works on a connection and in its transaction', async () => {
      const request = { sql: 'select 1 as id' };
      const answer = { columns: ['id'], rows: [['1']] };

      await withDriver(kind, async (driver) => {
        const connection = await driver.acquireConnection();
        expect(await all(connection, request)).toEqual(answer);
        const transaction = await connection.beginTransaction();
        expect(await all(transaction, request)).toEqual(answer);
        expect(await all(await transaction.savepoint('sp'), request)).toEqual(answer);
        await transaction.rollback();
        await connection.release();
      });
    });

    it('prepares the statement once, and again when the server has lost it', async () => {
      await withDriver(kind, async (driver) => {
        const connection = await driver.acquireConnection();
        const handle = preparedStatementHandle();
        const request = { sql: 'select 1 as id', preparedStatementHandle: handle };
        await all(connection, request);
        const name = handle.get();
        await all(connection, request);
        expect(handle.get()).toBe(name);

        await connection.execute({ sql: 'deallocate all' });

        expect(await all(connection, request)).toEqual({ columns: ['id'], rows: [['1']] });
        expect(handle.get()).not.toBe(name);
        await connection.release();
      });
    });

    it('declines and sends nothing when the driver uses a cursor', async () => {
      const answers = await withDriver(
        kind,
        async (driver) => {
          const connection = await driver.acquireConnection();
          const request = { sql: 'this is not sql' };
          const declined = [driver.queryAll?.(request), connection.queryAll?.(request)];
          await connection.release();
          return declined;
        },
        { cursor: { batchSize: 1 } },
      );

      expect(answers).toEqual([undefined, undefined]);
    });
  });

  it('gives its connection back to the pool, also after an error', async () => {
    await withDriver('pgPool', async (driver, pool) => {
      await all(driver, { sql: 'select 1' });
      await all(driver, { sql: 'select 1 / 0' }).catch(() => undefined);

      expect({ total: pool.totalCount, idle: pool.idleCount }).toEqual({ total: 1, idle: 1 });
    });
  });

  it('declines before the driver is connected, so that query() reports it', () => {
    expect(
      postgresRuntimeDriverDescriptor.create().queryAll?.({ sql: 'select 1' }),
    ).toBeUndefined();
  });

  describe('with code around client.query', () => {
    const request = { sql: 'select $1::int4 as id', params: [7] };

    async function withWrappedQuery<T>(
      wrap: (query: (config: unknown) => Promise<pg.QueryResult>) => (config: unknown) => unknown,
      use: (driver: SqlQueryable) => Promise<T>,
    ): Promise<T> {
      return withDriver('pgPool', async (driver, pool) => {
        pool.on('connect', (client) => {
          const query = client.query.bind(client) as (config: unknown) => Promise<pg.QueryResult>;
          Object.assign(client, { query: wrap(query) });
        });
        return use(driver);
      });
    }

    const reads: readonly [string, (driver: SqlQueryable) => Promise<unknown>, unknown][] = [
      ['queryAll()', (driver) => all(driver, request), [['7']]],
      ['query()', (driver) => queryRows(driver, request.sql, request.params), [{ id: '7' }]],
      ['execute()', (driver) => driver.execute(request), [{ id: 7 }]],
    ];

    it.each(reads)(
      'shows it the rows of %s at once, and in the array it keeps',
      async (_name, read, rows) => {
        const seenAtOnce: unknown[] = [];
        const kept: unknown[] = [];

        await withWrappedQuery(
          (query) => async (config) => {
            const result = await query(config);
            if (JSON.stringify(config).includes(request.sql)) {
              seenAtOnce.push(...result.rows);
              kept.push(result.rows);
            }
            return result;
          },
          read,
        );

        expect({ seenAtOnce, kept }).toEqual({ seenAtOnce: rows, kept: [rows] });
      },
    );

    it.each([
      [
        'queryAll()',
        (driver: SqlQueryable) => all(driver, request),
        { columns: ['id'], rows: [['7']] },
      ],
      [
        'query()',
        (driver: SqlQueryable) => queryRows(driver, request.sql, request.params),
        [{ id: '7' }],
      ],
      ['execute()', (driver: SqlQueryable) => driver.execute(request), { affectedRows: 1 }],
    ])('answers %s from a result that cannot be changed', async (_name, read, answer) => {
      const freeze =
        (query: (config: unknown) => Promise<pg.QueryResult>) => async (config: unknown) =>
          Object.freeze(await query(config));

      expect(await withWrappedQuery<unknown>(freeze, read)).toEqual(answer);
    });

    it.each([
      ['queryAll()', (driver: SqlQueryable) => all(driver, request)],
      ['query()', (driver: SqlQueryable) => queryRows(driver, request.sql, request.params)],
    ])('refuses in %s a result object that it was given before', async (_name, read) => {
      const results = new Map<string, Promise<pg.QueryResult>>();

      await withWrappedQuery(
        (query) => (config) => {
          const key = JSON.stringify(config);
          const result = results.get(key) ?? query(config);
          results.set(key, result);
          return result;
        },
        async (driver) => {
          expect(await read(driver)).not.toEqual([]);
          await expect(read(driver)).rejects.toThrow(
            'answered with a result object that it had given before',
          );
        },
      );
    });

    it('takes a copy of a result as often as it is given', async () => {
      const copies = new Map<string, Promise<pg.QueryResult>>();

      const answers = await withWrappedQuery(
        (query) => (config) => {
          const key = JSON.stringify(config);
          const copy = copies.get(key) ?? query(config).then((result) => ({ ...result }));
          copies.set(key, copy);
          return copy;
        },
        async (driver) => [await all(driver, request), await all(driver, request)],
      );

      const answer = { columns: ['id'], rows: [['7']] };
      expect(answers).toEqual([answer, answer]);
    });
  });

  describe('with a stand-in for a client that answers every query with the same object', () => {
    async function withStandIn<T>(
      result: { rows: unknown[]; rowCount: number },
      use: (driver: SqlQueryable) => Promise<T>,
    ): Promise<T> {
      const client = Object.assign(new pg.Client(), {
        release() {},
        query: vi.fn().mockResolvedValue(result),
      });
      const pool = Object.assign(new pg.Pool(), { connect: async () => client });
      const driver = postgresRuntimeDriverDescriptor.create({ cursor: { disabled: true } });
      await driver.connect({ kind: 'pgPool', pool, ownedByDriver: false });
      return use(driver);
    }

    const request = { sql: 'select id from t' };

    it.each([
      [
        'queryAll()',
        (driver: SqlQueryable) => all(driver, request),
        { columns: ['id'], rows: [['7']] },
      ],
      ['query()', (driver: SqlQueryable) => queryRows(driver, request.sql), [{ id: '7' }]],
      ['execute()', (driver: SqlQueryable) => driver.execute(request), { affectedRows: 1 }],
    ])(
      'gives the same answer of %s each time, and leaves the object as it is',
      async (_name, read, answer) => {
        const result = { rows: [{ id: '7' }], rowCount: 1 };

        const answers = await withStandIn<unknown[]>(result, async (driver) => [
          await read(driver),
          await read(driver),
        ]);

        expect({ answers, result }).toEqual({
          answers: [answer, answer],
          result: { rows: [{ id: '7' }], rowCount: 1 },
        });
      },
    );
  });

  describe('with a client that ignores the array mode', () => {
    async function answeredWith(rows: readonly Record<string, unknown>[]) {
      const client = Object.assign(new pg.Client(), {
        release() {},
        query: async ({ text }: { text: string }) => ({
          rows: text === '' ? [] : rows,
          fields: [],
        }),
      });
      const pool = Object.assign(new pg.Pool(), { connect: async () => client });
      const driver = postgresRuntimeDriverDescriptor.create({ cursor: { disabled: true } });
      await driver.connect({ kind: 'pgPool', pool, ownedByDriver: false });
      return all(driver, { sql: 'select id, name from t' });
    }

    it('reads its records, in whichever order their columns are', async () => {
      const rows = [
        { id: '1', name: null },
        { name: 'x', id: '2' },
      ];

      expect(await answeredWith(rows)).toEqual({
        columns: ['id', 'name'],
        rows: [
          ['1', null],
          ['2', 'x'],
        ],
      });
    });

    it.each([
      ['lacks a column', { id: '2' }],
      ['has a column more', { id: '2', name: 'x', city: 'Oslo' }],
      ['has another column', { id: '2', city: 'Oslo' }],
    ])('refuses a record that %s', async (_case, second) => {
      await expect(answeredWith([{ id: '1', name: 'x' }, second])).rejects.toThrow(
        'Row 2 of the result has the columns',
      );
    });
  });
});
