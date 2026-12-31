import type { SqlQueryable } from '@internal/sql-relational-core/ast';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import Cursor from 'pg-cursor';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding, type PostgresCursorOptions } from '../src/postgres-driver';

type Row = { n: string };

const selectNumbers = (count: number) => `SELECT n FROM generate_series(1, ${count}) n`;
const SELECT_FAILING_AT_950 = 'SELECT n, 1 / (950 - n) AS one FROM generate_series(1, 2000) n';

describe('a loop over a cursor', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: ReturnType<typeof createBoundDriverFromBinding>;
  let requestedSizes: number[];

  const open = (cursor: PostgresCursorOptions, client: pg.ClientConfig = {}) => {
    const pool = new pg.Pool({
      connectionString: database.connectionString,
      max: 1,
      ...client,
    });
    driver = createBoundDriverFromBinding({ kind: 'pgPool', pool, ownedByDriver: true }, cursor);
  };

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);
  afterAll(() => database.close(), timeouts.spinUpPpgDev);
  beforeEach(() => {
    requestedSizes = [];
    const read = Cursor.prototype.read;
    vi.spyOn(Cursor.prototype, 'read').mockImplementation(function (
      this: Cursor,
      ...args: Parameters<Cursor['read']>
    ) {
      requestedSizes.push(args[0]);
      return Reflect.apply(read, this, args);
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    // All clients of this database share one session, and each new driver names its prepared statements from `pn_1` again.
    await driver.execute({ sql: 'DEALLOCATE ALL' });
    await driver.close();
  });

  const loop = async (
    on: SqlQueryable,
    request: Parameters<SqlQueryable['query']>[0],
    stopAfter = Number.POSITIVE_INFINITY,
  ) => {
    const got: string[] = [];
    let error: unknown;
    try {
      for await (const { n } of on.query<Row>(request)) {
        got.push(n);
        if (got.length === stopAfter) break;
      }
    } catch (thrown) {
      error = thrown;
    }
    return { rows: got.length, last: got.at(-1), error };
  };

  // The last size of each list is that of a read which gets no rows. From it, the driver knows that the result is complete.
  it.each([
    [{ batchSize: 'auto' }, [100, 100, 200, 400, 800, 1000]],
    [{}, [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100]],
    [{ batchSize: 400 }, [400, 400, 400, 400]],
  ] as const)(
    'with %o asks for the rows in these batches: %j',
    async (cursor, batches) => {
      open(cursor);

      expect(await loop(driver, { sql: selectNumbers(1000) })).toEqual({
        rows: 1000,
        last: '1000',
        error: undefined,
      });
      expect(requestedSizes).toEqual(batches);
    },
    timeouts.databaseOperation,
  );

  it(
    'asks for the next batch only when it has used up the last one',
    async () => {
      open({ batchSize: 'auto' });

      await loop(driver, { sql: selectNumbers(1000) }, 200);

      expect(requestedSizes).toEqual([100, 100]);
    },
    timeouts.databaseOperation,
  );

  it(
    'asks for no more rows than the loop uses up in about a second',
    async () => {
      open({ batchSize: 'auto' });
      const clock = performance.now.bind(performance);
      let worked = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => clock() + worked);

      for await (const _row of driver.query({ sql: selectNumbers(1000) })) worked += 4;

      expect(requestedSizes.slice(0, 3)).toEqual([100, 100, 200]);
      expect(Math.max(...requestedSizes)).toBeGreaterThan(200);
      expect(Math.max(...requestedSizes)).toBeLessThanOrEqual(250);
    },
    timeouts.databaseOperation,
  );

  it(
    'sizes a batch by the rows as they arrived, also when the loop empties them',
    async () => {
      open({ batchSize: 'auto' });

      const rows = driver.query<{ text: string }>({
        sql: "SELECT repeat('x', 100000) AS text FROM generate_series(1, 200)",
      });
      for await (const row of rows) row.text = '';

      expect(requestedSizes).toEqual([100, 41, 41, 41, 41]);
    },
    timeouts.databaseOperation,
  );

  it.each([
    [{ batchSize: 'auto' }, 800],
    [{}, 900],
    [{ batchSize: 1000 }, 0],
  ] as const)(
    'with %o gets no row of the batch that fails at row 950, but the error after %i rows, and leaves the connection usable',
    async (cursor, rows) => {
      open(cursor);

      expect(await loop(driver, { sql: SELECT_FAILING_AT_950 })).toMatchObject({
        rows,
        error: { sqlState: '22012' },
      });
      expect(await loop(driver, { sql: selectNumbers(3) })).toMatchObject({ rows: 3, last: '3' });
    },
    timeouts.databaseOperation,
  );
});
