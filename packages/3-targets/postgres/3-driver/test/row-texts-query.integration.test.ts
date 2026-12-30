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

describe('the rows that queryAll() returns', { timeout: timeouts.databaseOperation }, () => {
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
      create?: typeof pg.Client;
      prepare?: (client: pg.Client) => void;
      descriptor?: typeof postgresRuntimeDriverDescriptor;
    } = {},
  ): Promise<T> {
    const { create: ClientClass = pg.Client } = options;
    const client = new ClientClass({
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

    it('for a subclass whose query() is a changed copy of that of pg', async () => {
      const built = rowsBuiltByPg();
      const changed = vi.fn();
      // Its source begins like that of pg's method.
      class Copied extends pg.Client {
        override query(config: never, ...rest: never[]): never {
          if (config == null) {
            throw new TypeError('Client was passed a null or undefined query');
          }
          changed();
          return Reflect.apply(own, this, [config, ...rest]) as never;
        }
      }

      expect(
        (await withClient((driver) => read(driver, request), { create: Copied }))?.rows,
      ).toHaveLength(1);
      expect(changed).toHaveBeenCalled();
      expect(built).toHaveBeenCalled();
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

  describe('of an answer that is not complete', () => {
    type ClientOfPg = { _activeQuery: Record<string, (message: unknown) => void> };
    type Handler = (this: ClientOfPg, message: unknown) => void;
    type Message = 'RowDescription' | 'DataRow' | 'CommandComplete';
    const clientOfPg = pg.Client.prototype as unknown as Record<string, Handler>;
    const queryOfPg = pg.Query.prototype as unknown as Record<string, Handler>;

    /** Changes what pg's client does with a message, but only for our query object. */
    const change = (message: Message, handle: (pass: () => void, active: object) => void) => {
      const original = clientOfPg[`_handle${message}`];
      return vi.spyOn(clientOfPg, `_handle${message}`).mockImplementation(function (
        this: ClientOfPg,
        received,
      ) {
        const pass = () => original?.call(this, received);
        if (this._activeQuery?.constructor === pg.Query) pass();
        else handle(pass, this._activeQuery);
      });
    };
    const drop = (message: Message) => () => change(message, () => undefined);
    const twice = (message: Message) => () =>
      change(message, (pass) => {
        pass();
        pass();
      });
    const toPgsOwnMethod = (message: Message) => () => {
      const receive = queryOfPg[`handle${message}`];
      vi.spyOn(clientOfPg, `_handle${message}`).mockImplementation(function (
        this: ClientOfPg,
        received,
      ) {
        receive?.call(this._activeQuery as never, received);
      });
    };
    const dropAfterTheFirst = () => {
      let rows = 0;
      return change('DataRow', (pass) => {
        rows += 1;
        if (rows === 1) pass();
      });
    };

    const twoRows = {
      sql: 'select null as a, $1::text as b from generate_series(1, 2)',
      params: ['x'],
    };

    it.each([
      ['no column names', drop('RowDescription')],
      ['the column names twice', twice('RowDescription')],
      ['the column names in a method of pg', toPgsOwnMethod('RowDescription')],
      ['no rows', drop('DataRow')],
      ['only the first row', dropAfterTheFirst],
      ['each row twice', twice('DataRow')],
      [
        'the column names and the rows in methods of pg',
        () => {
          toPgsOwnMethod('RowDescription')();
          toPgsOwnMethod('DataRow')();
        },
      ],
      ['no end of the statement', drop('CommandComplete')],
      ['the end of the statement twice', twice('CommandComplete')],
    ])(
      'are refused, and the connection is closed, when the driver gets %s',
      async (_name, spoil) => {
        const error = { code: 'DRIVER.ANSWER_NOT_RECEIVED' };
        // Before the client connects, because it then binds its handlers.
        spoil();
        const outcome = await withClient(async (driver) => ({
          failed: await read(driver, twoRows).catch((thrown: unknown) => thrown),
          next: await read(driver, request).catch((thrown: unknown) => thrown),
        }));

        expect(outcome).toMatchObject({
          failed: {
            ...error,
            message: expect.stringContaining('closed the connection'),
            why: expect.stringContaining('did not reach the driver'),
            nextActions: [
              { kind: 'user-choice', label: expect.stringContaining('wait until the server') },
              { kind: 'user-choice', label: expect.stringContaining('version of pg') },
            ],
          },
          next: { code: 'DRIVER.NOT_CONNECTED' },
        });
      },
    );

    it('are refused also when they have no columns', async () => {
      dropAfterTheFirst();

      await expect(
        withClient((driver) =>
          read(driver, { sql: 'select from generate_series(1, $1::int4)', params: [2] }),
        ),
      ).rejects.toMatchObject({ code: 'DRIVER.ANSWER_NOT_RECEIVED' });
    });

    it('are read on another connection of the pool afterwards', async () => {
      const pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
      const driver = postgresRuntimeDriverDescriptor.create({ cursor: { disabled: true } });
      await driver.connect({ kind: 'pgPool', pool, ownedByDriver: false });
      try {
        let dropped = false;
        change('CommandComplete', (pass) => {
          if (dropped) pass();
          dropped = true;
        });
        await expect(read(driver, twoRows)).rejects.toMatchObject({
          code: 'DRIVER.ANSWER_NOT_RECEIVED',
        });

        expect(await read(driver, request)).toEqual({ columns: ['a', 'b'], rows: [['x', '2']] });
      } finally {
        await pool.end();
      }
    });

    it('are built by pg, when its query class lacks a method that ours needs', async () => {
      const built = rowsBuiltByPg();
      const descriptor = Object.getOwnPropertyDescriptor(queryOfPg, 'handleCommandComplete');
      const { handleCommandComplete } = queryOfPg;
      vi.spyOn(clientOfPg, '_handleCommandComplete').mockImplementation(function (
        this: ClientOfPg,
        received,
      ) {
        handleCommandComplete?.call(this._activeQuery as never, received);
      });
      Reflect.deleteProperty(queryOfPg, 'handleCommandComplete');
      try {
        expect(await withClient((driver) => read(driver, request))).toEqual({
          columns: ['a', 'b'],
          rows: [['x', '2']],
        });
      } finally {
        Object.defineProperty(queryOfPg, 'handleCommandComplete', descriptor ?? {});
      }
      expect(built).toHaveBeenCalledTimes(1);
    });
  });

  describe('of a statement whose command tag', () => {
    const inTable =
      (...statements: readonly string[]) =>
      (given: SqlExecuteRequest) =>
        withClient(async (driver) => {
          await driver.execute({ sql: 'drop table if exists t' });
          await driver.execute({ sql: 'create temp table t (n int4)' });
          for (const sql of statements) await driver.execute({ sql });
          return read(driver, given);
        });

    it('only reports a count are none', async () => {
      const insert = { sql: 'insert into t select generate_series(1, $1::int4)', params: [3] };

      expect(await inTable()(insert)).toEqual({ columns: [], rows: [] });
    });

    it.each<[string, readonly string[], SqlExecuteRequest, readonly unknown[]]>([
      [
        'counts returned rows',
        [],
        { sql: 'insert into t select generate_series(1, $1::int4) returning n', params: [2] },
        [['1'], ['2']],
      ],
      [
        'comes from a rule that returns other rows',
        ['create rule r as on insert to t do instead select 7 as n union all select 8'],
        { sql: 'insert into t values ($1::int4) returning n', params: [1] },
        [['7'], ['8']],
      ],
      [
        'counts no rows, because a trigger keeps them out',
        [
          "create function pg_temp.skip() returns trigger language plpgsql as 'begin return null; end'",
          'create trigger s before insert on t for each row execute function pg_temp.skip()',
        ],
        { sql: 'insert into t values ($1::int4) returning n', params: [1] },
        [],
      ],
      [
        'has no count, as that of SHOW',
        ["set application_name = 'counted'"],
        { sql: 'show application_name', preparedStatementHandle: handle() },
        [['counted']],
      ],
    ])('%s are all there', async (_name, statements, given, rows) => {
      const answer = await inTable(...statements)(given).catch((error: Error) => error);

      if (answer instanceof Error) expect(answer.message).toContain('RETURNING');
      else expect(answer?.rows).toEqual(rows);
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
