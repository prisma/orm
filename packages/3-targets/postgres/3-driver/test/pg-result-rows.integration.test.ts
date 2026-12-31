import type { SqlQueryable } from '@internal/sql-relational-core/ast';
import { fetchWholeResult } from '@internal/sql-relational-core/family-wiring';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import pg, { type QueryResult } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postgresRuntimeDriverDescriptor from '../src/exports/runtime';
import { clientClassFromSource, replaceQueryBody } from './changed-pg';
import { queryRows } from './sql-queryable-test-utils';

type Query = (statement: unknown) => Promise<QueryResult>;
type Around = (query: Query) => Query;

const request = { sql: 'select $1::int4 as id', params: [7] };
const isRequest = (statement: unknown) => JSON.stringify(statement).includes(request.sql);

const wholeResult = async (driver: SqlQueryable) => fetchWholeResult(driver.query(request));
const query = (driver: SqlQueryable) => queryRows(driver, request.sql, request.params);
const execute = (driver: SqlQueryable) => driver.execute(request);

const answers = { columns: ['id'], rows: [['7']] };
const answersAsRecords = { columns: ['id'], rows: [{ id: '7' }] };
const reads: readonly [string, (driver: SqlQueryable) => Promise<unknown>, unknown][] = [
  ['the whole result', wholeResult, answers],
  ['query()', query, [{ id: '7' }]],
  ['execute()', execute, { affectedRows: 1 }],
];

const throughQueryOf = (client: pg.Client): Query => client.query.bind(client);

const waysAround: readonly [string, (around: Around) => new () => pg.Client][] = [
  [
    'pg rewritten while it was loaded, as New Relic and Sentry do, and code',
    (around) => {
      const Rewritten = clientClassFromSource(
        replaceQueryBody('this.original = original; return this.around(config)'),
      );
      return class extends Rewritten {
        declare original: () => Promise<QueryResult>;
        readonly around = around(() => this.original());
      };
    },
  ],
  [
    'the method of pg.Client replaced, as tracing tools do,',
    (around) => {
      const own = pg.Client.prototype.query;
      const wrapped = new WeakMap<object, Query>();
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        const run = own.bind(this) as (...all: unknown[]) => Promise<QueryResult>;
        if (args.length > 1) return run(...args);
        const known = wrapped.get(this) ?? around(run);
        wrapped.set(this, known);
        return known(args[0]);
      } as never);
      return pg.Client;
    },
  ],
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

  async function withPool<T>(
    Client: new () => pg.Client,
    use: (driver: ReturnType<typeof postgresRuntimeDriverDescriptor.create>) => Promise<T>,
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

      expect(await withPool(Client, wholeResult)).toEqual(answersAsRecords);
      expect(seen).toEqual([{ id: '7' }]);
    });

    it.each([['the whole result', wholeResult, answersAsRecords], ...reads.slice(1)] as const)(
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
        await wholeResult(driver),
        await wholeResult(driver),
      ]);

      expect(twice).toEqual([answersAsRecords, answersAsRecords]);
    });
  });

  it('stay there after explain(), too, when the method of pg.Client is replaced', async () => {
    const results: QueryResult[] = [];
    const own = pg.Client.prototype.query;
    vi.spyOn(pg.Client.prototype, 'query').mockImplementation(async function (
      this: pg.Client,
      ...args: unknown[]
    ) {
      const result = await (own.bind(this) as (...all: unknown[]) => Promise<QueryResult>)(...args);
      if (String(args[0]).startsWith('EXPLAIN')) results.push(result);
      return result;
    } as never);

    const explained = await withPool(pg.Client, async (driver) => driver.explain?.(request));

    expect(explained?.rows).toHaveLength(1);
    expect(results.map(({ rows }) => rows.length)).toEqual([1]);
  });

  it('are records for a wrapper that comes while the statement waits for its turn', async () => {
    const seen: unknown[] = [];
    const answer = await withPool(pg.Client, async (driver) => {
      const connection = await driver.acquireConnection();
      const first = connection.execute({ sql: 'select pg_sleep(0.05)' });
      const waiting = fetchWholeResult(connection.query(request));
      await new Promise((resolve) => setTimeout(resolve, 10));
      const own = pg.Client.prototype.query;
      const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(async function (
        this: pg.Client,
        statement: unknown,
      ) {
        const result = await (own.bind(this) as Query)(statement);
        seen.push(result);
        // The wrapper is gone again before the driver looks at the result.
        spy.mockRestore();
        return result;
      } as never);
      await first;
      const rows = await waiting;
      await connection.release();
      return rows;
    });

    expect(answer).toEqual(answersAsRecords);
    expect(seen).toMatchObject([{ rows: [{ id: '7' }] }]);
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
