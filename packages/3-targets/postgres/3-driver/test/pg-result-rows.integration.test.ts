import { inspect } from 'node:util';
import type {
  SqlConnection,
  SqlQueryable,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import pg, { type QueryResult } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postgresRuntimeDriverDescriptor from '../src/exports/runtime';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { queryRows } from './sql-queryable-test-utils';

type Query = (statement: unknown) => Promise<QueryResult>;
type Around = (query: Query) => Query;

const request = { sql: 'select $1::int4 as id', params: [7] };
const isRequest = (statement: unknown) => JSON.stringify(statement).includes(request.sql);

const queryAll = (driver: SqlQueryable) => Promise.resolve(driver.queryAll?.(request));
const query = (driver: SqlQueryable) => queryRows(driver, request.sql, request.params);
const execute = (driver: SqlQueryable) => driver.execute(request);

const answers = { columns: ['id'], rows: [['7']] };
const answersAsRecords = { columns: ['id'], rows: [{ id: '7' }] };
const reads: readonly [string, (driver: SqlQueryable) => Promise<unknown>, unknown][] = [
  ['queryAll()', queryAll, answers],
  ['query()', query, [{ id: '7' }]],
  ['execute()', execute, { affectedRows: 1 }],
];

const throughQueryOf = (client: pg.Client): Query => client.query.bind(client);

/** Each way to put code around the `query` of a client, other than to replace the method of pg's class. */
const waysAround: readonly [string, (around: Around) => new () => pg.Client][] = [
  [
    'a function set on the client',
    (around) =>
      class extends pg.Client {
        constructor(config?: pg.ClientConfig) {
          super(config);
          Object.assign(this, { query: around(throughQueryOf(this)) });
        }
      },
  ],
  [
    'a subclass',
    (around) => {
      class Around extends pg.Client {}
      const own = Around.prototype.query;
      const wrapped = new WeakMap<object, Query>();
      Object.assign(Around.prototype, {
        query(this: pg.Client, statement: unknown) {
          const known = wrapped.get(this) ?? around(own.bind(this) as Query);
          wrapped.set(this, known);
          return known(statement);
        },
      });
      return Around;
    },
  ],
  [
    'a Proxy',
    (around) =>
      new Proxy(pg.Client, {
        construct: (Client, [config]: [pg.ClientConfig?]) => {
          const client = new Client(config);
          const wrapped = around(throughQueryOf(client));
          return new Proxy(client, {
            get: (target, key) => {
              if (key === 'query') return wrapped;
              const value = Reflect.get(target, key, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      }),
  ],
];

const cacheThatGives =
  (copy: (result: QueryResult) => QueryResult): Around =>
  (run) => {
    const cache = new Map<string, QueryResult>();
    return async (statement) => {
      const key = JSON.stringify(statement);
      const cached = cache.get(key);
      if (cached !== undefined) return copy(cached);
      const result = await run(statement);
      cache.set(key, result);
      return result;
    };
  };

const caches: readonly [string, Around][] = [
  ['the same object', cacheThatGives((result) => result)],
  ['a shallow copy', cacheThatGives((result) => ({ ...result }))],
  [
    'a copy of the rows',
    cacheThatGives((result) => ({ ...result, rows: result.rows.map((row) => row) })),
  ],
  ['a copy made through JSON', cacheThatGives((result) => JSON.parse(JSON.stringify(result)))],
];

describe('the rows in the result of pg', { timeout: timeouts.databaseOperation }, () => {
  let database: DevDatabase;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database?.close();
  }, timeouts.spinUpPpgDev);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(reads)(
    'gives the rows of %s, and takes them out, when it is a first statement that went with the BEGIN',
    async (_name, read, answer) => {
      const joined: QueryResult[] = [];
      const { prototype } = Reflect.get(pg.Client, 'Query') as {
        prototype: { handleReadyForQuery(...args: unknown[]): void };
      };
      const own = prototype.handleReadyForQuery;
      vi.spyOn(prototype, 'handleReadyForQuery').mockImplementation(function (
        this: object,
        ...args
      ) {
        if (Reflect.get(this, 'beginConfirmed') === true) joined.push(Reflect.get(this, '_result'));
        return own.apply(this, args);
      });
      const pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: true },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      try {
        const connection = await vi.waitFor(
          (): Promise<SqlConnection> => driver.acquireConnection(),
          {
            timeout: timeouts.databaseOperation,
          },
        );
        const transaction = await connection.beginTransaction({
          [Symbol.for('@prisma/begin-with-first-statement')]: true,
        } as SqlTransactionOptions);
        expect(await read(transaction)).toEqual(answer);
        await transaction.commit();
        await connection.release();
      } finally {
        await driver.close();
      }

      expect(joined).toHaveLength(1);
      expect(() => joined[0]?.rows.length).toThrow(
        expect.objectContaining({ code: 'DRIVER.RESULT_ROWS_TAKEN' }),
      );
    },
  );

  async function withPool<T>(
    Client: new () => pg.Client,
    use: (driver: SqlQueryable) => Promise<T>,
  ): Promise<T> {
    const pool = new pg.Pool({
      connectionString: database.connectionString,
      max: 1,
      ...{ Client },
    });
    const driver = postgresRuntimeDriverDescriptor.create({ cursor: { disabled: true } });
    await driver.connect({ kind: 'pgPool', pool, ownedByDriver: false });
    try {
      // The server takes one connection at a time, and may still be closing that of the last test.
      await vi.waitFor(() => driver.execute({ sql: 'select 1' }), {
        timeout: timeouts.databaseOperation,
      });
      return await use(driver);
    } finally {
      await driver.close();
      await pool.end();
    }
  }

  describe.each(waysAround)('with %s around query', (_way, clientWith) => {
    it('are records, as pg gives them unless it is asked for lists', async () => {
      const seen: unknown[] = [];
      const Client = clientWith((run) => async (statement) => {
        const result = await run(statement);
        if (isRequest(statement)) seen.push(...result.rows);
        return result;
      });

      expect(await withPool(Client, queryAll)).toEqual(answersAsRecords);
      expect(seen).toEqual([{ id: '7' }]);
    });

    it.each([['queryAll()', queryAll, answersAsRecords], ...reads.slice(1)] as const)(
      '%s leaves them there',
      async (_name, read, answer) => {
        const results: QueryResult[] = [];
        const Client = clientWith((run) => async (statement) => {
          const result = await run(statement);
          if (isRequest(statement)) results.push(result);
          return result;
        });

        expect(await withPool(Client, read)).toEqual(answer);
        expect(results.map(({ rows }) => rows.length)).toEqual([1]);
      },
    );

    it.each(caches)('a cache that gives %s answers as before', async (_name, cache) => {
      const twice = await withPool(clientWith(cache), async (driver) => [
        await queryAll(driver),
        await queryAll(driver),
      ]);

      expect(twice).toEqual([answersAsRecords, answersAsRecords]);
    });
  });

  describe('with the method of pg.Client replaced', () => {
    function replaceQuery(around: Around): void {
      const own = pg.Client.prototype.query;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        const run = own.bind(this) as (...all: unknown[]) => Promise<QueryResult>;
        return args.length > 1 ? run(...args) : around(run)(args[0]);
      } as never);
    }

    it.each(reads)(
      'shows the rows of %s at once and in the array it keeps, and refuses to give them later',
      async (_name, read, answer) => {
        const seen: { atOnce: number; array: unknown[]; result: QueryResult }[] = [];
        replaceQuery((run) => async (statement) => {
          const result = await run(statement);
          if (isRequest(statement)) {
            seen.push({ atOnce: result.rows.length, array: result.rows, result });
          }
          return result;
        });

        expect(await withPool(pg.Client, read)).toEqual(answer);

        expect(seen.map(({ atOnce, array }) => [atOnce, array.length])).toEqual([[1, 1]]);
        for (const { result } of seen) {
          for (const readLater of [
            () => result.rows.length,
            () => [...result.rows],
            () => Object.keys(result.rows),
            () => JSON.stringify(result),
          ]) {
            expect(readLater).toThrow(
              expect.objectContaining({
                code: 'DRIVER.RESULT_ROWS_TAKEN',
                category: 'DRIVER',
                why: expect.stringContaining('Client.prototype.query'),
                nextActions: [
                  { kind: 'edit-file', label: expect.stringContaining('copy the result') },
                  { kind: 'edit-file', label: expect.stringContaining('on each client') },
                ],
              }),
            );
          }
        }
      },
    );

    it('takes the rows of explain() too', async () => {
      const results: QueryResult[] = [];
      const own = pg.Client.prototype.query;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(async function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        const result = await (own.bind(this) as (...all: unknown[]) => Promise<QueryResult>)(
          ...args,
        );
        if (JSON.stringify(args[0]).includes('EXPLAIN')) results.push(result);
        return result;
      } as never);

      const explained = await withPool(pg.Client, async (driver) => driver.explain?.(request));

      expect(explained?.rows).toHaveLength(1);
      expect(results).toHaveLength(1);
      expect(() => results[0]?.rows.length).toThrow(
        expect.objectContaining({ code: 'DRIVER.RESULT_ROWS_TAKEN' }),
      );
    });

    it('says in console.log what became of the rows, and lets nobody take that text for one', async () => {
      const results: QueryResult[] = [];
      replaceQuery((run) => async (statement) => {
        const result = await run(statement);
        if (isRequest(statement)) results.push(result);
        return result;
      });
      await withPool(pg.Client, queryAll);
      const [result] = results;
      const rows = result?.rows ?? [];

      expect(inspect(result)).toContain(
        "rows: [ 'taken by Prisma, see DRIVER.RESULT_ROWS_TAKEN' ]",
      );
      const attempts: Record<string, () => unknown> = {
        index: () => rows[0],
        destructuring: () => {
          const [first] = rows;
          return first;
        },
        at: () => rows.at(0),
        map: () => rows.map((row) => row),
        forEach: () => rows.forEach(() => {}),
        concat: () => [].concat(rows as never),
        spread: () => ({ ...rows }),
        entries: () => Object.entries(rows),
        values: () => Object.values(rows),
        in: () => 0 in rows,
        hasOwn: () => Object.hasOwn(rows, 0),
        descriptor: () => Object.getOwnPropertyDescriptor(rows, 0),
        names: () => Object.getOwnPropertyNames(rows),
        from: () => Array.from(rows),
        json: () => JSON.stringify(rows),
        text: () => String(rows),
        clone: () => structuredClone(rows),
        apply: () => Math.max.apply(null, rows),
        write: () => {
          rows[0] = {};
        },
        empty: () => {
          rows.length = 0;
        },
        remove: () => Reflect.deleteProperty(rows, 0),
        define: () => Object.defineProperty(rows, 0, { value: {} }),
        freeze: () => Object.freeze(rows),
        preventExtensions: () => Object.preventExtensions(rows),
        setPrototypeOf: () => Object.setPrototypeOf(rows, null),
      };
      const answered = Object.keys(attempts).filter((name) => {
        try {
          attempts[name]?.();
          return true;
        } catch {
          return false;
        }
      });
      expect(answered).toEqual([]);
    });

    it.each(caches)('never answers empty from a cache that gives %s', async (_name, cache) => {
      let around: Query | undefined;
      replaceQuery((run) => {
        around ??= cache(run);
        return around;
      });

      await withPool(pg.Client, async (driver) => {
        expect(await queryAll(driver)).toEqual(answers);
        await expect(queryAll(driver)).rejects.toMatchObject({ code: 'DRIVER.RESULT_ROWS_TAKEN' });
      });
    });

    it('execute() accepts a result whose rows were taken', async () => {
      let around: Query | undefined;
      replaceQuery((run) => {
        around ??= cacheThatGives((result) => result)(run);
        return around;
      });

      const stats = await withPool(pg.Client, async (driver) => [
        await execute(driver),
        await execute(driver),
      ]);

      expect(stats).toEqual([{ affectedRows: 1 }, { affectedRows: 1 }]);
    });

    it.each(reads)('%s leaves alone a result that pg did not make', async (_name, read) => {
      const result = { rows: [{ id: '7' }], rowCount: 1 };
      vi.spyOn(pg.Client.prototype, 'query').mockResolvedValue(result as never);

      const [first, second] = await withPool(pg.Client, async (driver) => [
        await read(driver),
        await read(driver),
      ]);

      expect({ second, result }).toEqual({
        second: first,
        result: { rows: [{ id: '7' }], rowCount: 1 },
      });
    });
  });
});
