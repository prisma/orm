import type { SqlExecuteRequest, SqlQueryable } from '@internal/sql-relational-core/ast';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postgresRuntimeDriverDescriptor from '../src/exports/runtime';

const request = { sql: 'select $1::text as a, $2::int4 as b', params: ['x', 2] };

function handle() {
  let value: unknown;
  return {
    get: () => value,
    set: (next: unknown) => {
      value = next;
    },
  };
}

describe('the rows of a statement', { timeout: timeouts.databaseOperation }, () => {
  let database: DevDatabase;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database?.close();
  }, timeouts.spinUpPpgDev);

  afterEach(() => vi.restoreAllMocks());

  async function withClient<T>(
    use: (driver: SqlQueryable) => Promise<T>,
    options: {
      config?: pg.ClientConfig;
      prepare?: (client: pg.Client) => void;
      descriptor?: typeof postgresRuntimeDriverDescriptor;
    } = {},
  ): Promise<T> {
    const client = new pg.Client({
      connectionString: database.connectionString,
      ...options.config,
    });
    options.prepare?.(client);
    const { descriptor = postgresRuntimeDriverDescriptor } = options;
    const driver = descriptor.create({ cursor: { disabled: true } });
    // The server takes one connection at a time, and may still be closing that of the last test.
    await vi.waitFor(() => client.connect(), { timeout: timeouts.databaseOperation });
    try {
      await driver.connect({ kind: 'pgClient', client, ownedByDriver: false });
      // It keeps the prepared statements of earlier connections.
      await driver.execute({ sql: 'deallocate all' });
      return await use(driver);
    } finally {
      await client.end();
    }
  }

  const read = (driver: SqlQueryable, given: SqlExecuteRequest) =>
    Promise.resolve(driver.queryAll?.(given));

  /** What pg's own `Query` does for each row, and ours does not. */
  const rowsBuiltByPg = () => vi.spyOn(pg.Query.prototype as never, 'handleDataRow' as never);

  /** A `query` of the client's own keeps our query object away from it. */
  const wrap = (client: pg.Client) => {
    client.query = client.query.bind(client) as typeof client.query;
  };

  describe('are kept as the texts that the parser of pg read', () => {
    it.each<[string, SqlExecuteRequest]>([
      ['with parameters', request],
      ['of a prepared statement', { ...request, preparedStatementHandle: handle() }],
      [
        'of a prepared statement without parameters',
        { sql: "select 'x' as a, 2 as b", preparedStatementHandle: handle() },
      ],
    ])('for a statement %s', async (_name, given) => {
      const built = rowsBuiltByPg();

      expect(await withClient((driver) => read(driver, given))).toEqual({
        columns: ['a', 'b'],
        rows: [['x', '2']],
      });
      expect(built).not.toHaveBeenCalled();
    });
  });

  describe('are built by pg', () => {
    const own = pg.Client.prototype.query;

    it('for a text without parameters, which may hold several statements', async () => {
      const built = rowsBuiltByPg();

      expect(await withClient((driver) => read(driver, { sql: 'select 1 as id' }))).toEqual({
        columns: ['id'],
        rows: [['1']],
      });
      await expect(
        withClient((driver) => read(driver, { sql: 'select 1 as id; select 2 as id' })),
      ).rejects.toMatchObject({ code: 'DRIVER.MULTIPLE_STATEMENTS' });
      expect(built).toHaveBeenCalledTimes(3);
    });

    it('when a tool patches the class of the client, whose copy of our query would have no methods', async () => {
      const built = rowsBuiltByPg();
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        config: object,
        ...rest: unknown[]
      ) {
        return Reflect.apply(own, this, [
          typeof config === 'object' ? { ...config } : config,
          ...rest,
        ]);
      } as never);

      expect(await withClient((driver) => read(driver, request))).toEqual({
        columns: ['a', 'b'],
        rows: [['x', '2']],
      });
      expect(built).toHaveBeenCalledTimes(1);
    });

    it('when the client has a query() of its own, as records', async () => {
      const built = rowsBuiltByPg();

      expect(await withClient((driver) => read(driver, request), { prepare: wrap })).toEqual({
        columns: ['a', 'b'],
        rows: [{ a: 'x', b: '2' }],
      });
      expect(built).toHaveBeenCalledTimes(1);
    });
  });

  describe('are the same as those that pg builds', () => {
    it.each([
      ['no row', 'select 1 as id where $1::int4 is null', [1]],
      ['null, empty and long texts', "select null as a, '' as b, repeat($1, 70000) as c", ['é']],
      ['many rows', 'select n, n * 2 as twice from generate_series(1, $1::int4) n', [1200]],
      [
        'values of many types',
        "select $1::int4 as n, 1.50::numeric as d, true as t, array[1, null]::int4[] as l, '{\"a\": 1}'::jsonb as j, '\\x00ff'::bytea as x, '2026-01-02 03:04:05+00'::timestamptz as z",
        [1],
      ],
    ])('for %s', async (_name, sql, params) => {
      const given = { sql, params };
      const ours = await withClient((driver) => read(driver, given));
      const byPg = await withClient((driver) => read(driver, given), { prepare: wrap });

      expect(
        ours?.rows.map((row) =>
          Object.fromEntries(ours.columns.map((c, i) => [c, (row as unknown[])[i]])),
        ),
      ).toEqual(byPg?.rows);
    });

    it('for a column name that occurs twice, which a list can hold', async () => {
      const given = { sql: 'select 1 as id, $1::int4 as id', params: [2] };

      expect(await withClient((driver) => read(driver, given))).toEqual({
        columns: ['id', 'id'],
        rows: [['1', '2']],
      });
    });
  });

  describe('from a pg that hands them over in another way', () => {
    type ClientOfPg = { _activeQuery: object };
    type Handler = (this: ClientOfPg, message: unknown) => void;
    const clientOfPg = pg.Client.prototype as unknown as Record<string, Handler>;
    const queryOfPg = pg.Query.prototype as unknown as Record<string, (message: unknown) => void>;

    /** The client of pg passes this message to a method of `Query` that ours does not replace. */
    const passToPg = (message: 'RowDescription' | 'DataRow') => {
      const receive = queryOfPg[`handle${message}`];
      vi.spyOn(clientOfPg, `_handle${message}`).mockImplementation(function (
        this: ClientOfPg,
        received,
      ) {
        receive?.call(this._activeQuery, received);
      });
    };
    const drop = (message: 'RowDescription' | 'DataRow') =>
      vi.spyOn(clientOfPg, `_handle${message}`).mockImplementation(() => undefined);

    const expected = { columns: ['a', 'b'], rows: [['x', '2']] };

    it('are those that pg collected, when neither method of ours is called', async () => {
      passToPg('RowDescription');
      passToPg('DataRow');

      expect(await withClient((driver) => read(driver, request))).toEqual(expected);
    });

    it('have the column names of pg, when only the rows reach us', async () => {
      passToPg('RowDescription');

      expect(await withClient((driver) => read(driver, request))).toEqual(expected);
    });

    it('are built by pg, when its Query no longer has a method of that name', async () => {
      const { handleDataRow } = queryOfPg;
      const built = vi.fn();
      vi.spyOn(clientOfPg, '_handleDataRow').mockImplementation(function (
        this: ClientOfPg,
        received,
      ) {
        built();
        handleDataRow?.call(this._activeQuery, received);
      });
      Reflect.deleteProperty(queryOfPg, 'handleDataRow');
      try {
        expect(await withClient((driver) => read(driver, request))).toEqual(expected);
      } finally {
        Object.defineProperty(queryOfPg, 'handleDataRow', {
          value: handleDataRow,
          configurable: true,
          writable: true,
        });
      }
      expect(built).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['reach nobody', () => drop('DataRow')],
      [
        'reach us only in part',
        () => {
          const once = drop('DataRow');
          once.mockImplementationOnce(function (this: ClientOfPg, received) {
            Reflect.get(this._activeQuery, 'handleDataRow').call(this._activeQuery, received);
          });
        },
      ],
      ['reach a pg that got no column names', () => passToPg('DataRow')],
    ])('are an error and not an incomplete result, when they %s', async (_name, change) => {
      change();

      await expect(
        withClient((driver) =>
          read(driver, {
            sql: 'select null as a, $1::text as b from generate_series(1, 2)',
            params: [null],
          }),
        ),
      ).rejects.toMatchObject({
        code: 'DRIVER.ROWS_NOT_RECEIVED',
        message: expect.stringContaining('The server reported 2 rows, but'),
        fix: expect.stringContaining('pg'),
      });
    });

    it('are built by pg, when a test gives it no Query', async () => {
      vi.resetModules();
      vi.doMock('pg', async (importOriginal) => ({
        ...(await importOriginal<typeof import('pg')>()),
        Query: undefined,
      }));
      const { default: descriptor } = await import('../src/exports/runtime');
      vi.doUnmock('pg');

      expect(await withClient((driver) => read(driver, request), { descriptor })).toEqual(expected);
    });

    it('are still none for a statement that only reports a count', async () => {
      const insert = { sql: 'insert into t select generate_series(1, $1::int4)', params: [3] };

      expect(
        await withClient(async (driver) => {
          await driver.execute({ sql: 'create temp table t (n int4)' });
          return read(driver, insert);
        }),
      ).toEqual({ columns: [], rows: [] });
    });
  });

  describe('that fail', () => {
    const outcome = (driver: SqlQueryable, given: SqlExecuteRequest) =>
      read(driver, given).then(
        (answer) => answer,
        (error: Error & { sqlState?: string; code?: string }) => ({
          name: error.name,
          message: error.message,
          sqlState: error.sqlState,
          code: error.code,
        }),
      );

    it.each<[string, SqlExecuteRequest]>([
      ['a statement that the server refuses', { sql: 'select $1::int4 from nowhere', params: [1] }],
      [
        'an error in the middle of the rows',
        { sql: 'select 10 / ($1::int4 - n) from generate_series(1, 9) n', params: [5] },
      ],
      ['several statements with parameters', { sql: 'select $1::int4; select 2', params: [1] }],
      [
        'a parameter that cannot be sent',
        {
          sql: 'select $1::text',
          params: [
            {
              toPostgres() {
                throw new Error('cannot be sent');
              },
            },
          ],
        },
      ],
    ])('give the same error after %s, and leave the connection usable', async (_name, given) => {
      const after = async (driver: SqlQueryable) => [
        await outcome(driver, given),
        (await read(driver, request))?.rows.length,
      ];
      const ours = await withClient(after);

      expect(ours).toEqual(await withClient(after, { prepare: wrap }));
      expect(ours).toEqual([expect.objectContaining({ message: expect.any(String) }), 1]);
    });

    it('end with the query_timeout of pg', async () => {
      const slow = { sql: 'select pg_sleep($1::float8)', params: [0.4] };

      await expect(
        withClient((driver) => read(driver, slow), { config: { query_timeout: 50 } }),
      ).rejects.toThrow('Query read timeout');
    });

    it('have an error whose stack leads to the driver, and not to the socket', async () => {
      const error = await withClient((driver) =>
        read(driver, { sql: 'select $1::int4 from nowhere', params: [1] }).catch(
          (thrown: Error) => thrown,
        ),
      );

      const { cause } = error as Error;
      expect((cause as Error).stack).toContain('postgres-driver');
      expect((cause as Error).stack).not.toContain('onStreamRead');
    });
  });
});
