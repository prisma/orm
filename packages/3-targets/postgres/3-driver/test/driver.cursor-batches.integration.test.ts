import type { SqlQueryable } from '@internal/sql-relational-core/ast';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import Cursor from 'pg-cursor';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding, type PostgresCursorOptions } from '../src/postgres-driver';

type Row = { n: string };

const selectNumbers = (count: number) => `SELECT n FROM generate_series(1, ${count}) n`;
const SELECT_FAILING_AT_950 = 'SELECT n, 1 / (950 - n) AS one FROM generate_series(1, 2000) n';

const preparedHandle = () => {
  let name: unknown;
  return {
    get: () => name,
    set: (value: unknown) => {
      name = value;
    },
  };
};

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

  describe.each([[{ batchSize: 'auto' }], [{}], [{ batchSize: 1000 }]] as const)(
    'that meets a failing row, with %o',
    (cursor) => {
      const failure = {
        rows: 949,
        last: '949',
        error: expect.objectContaining({ sqlState: '22012' }),
      };

      it.each([
        ['a plain statement', () => ({ sql: SELECT_FAILING_AT_950 })],
        [
          'a named statement',
          () => ({ sql: SELECT_FAILING_AT_950, preparedStatementHandle: preparedHandle() }),
        ],
      ])(
        'gets every row before it, then the error, and leaves the connection usable: %s',
        async (_, request) => {
          open(cursor);

          expect(await loop(driver, request())).toEqual(failure);
          expect(await loop(driver, { sql: selectNumbers(3) })).toMatchObject({
            rows: 3,
            last: '3',
          });
        },
        timeouts.databaseOperation,
      );

      it(
        'does the same in a transaction, which can then be rolled back',
        async () => {
          open(cursor);
          const connection = await driver.acquireConnection();
          const transaction = await connection.beginTransaction();

          expect(await loop(transaction, { sql: SELECT_FAILING_AT_950 })).toEqual(failure);

          await transaction.rollback();
          expect(await loop(connection, { sql: selectNumbers(3) })).toMatchObject({
            rows: 3,
            last: '3',
          });
          await connection.release();
        },
        timeouts.databaseOperation,
      );

      it(
        'gets the error also when it stops at one of the rows before it, because everything the statement did is undone',
        async () => {
          open(cursor);
          await driver.execute({ sql: 'CREATE TABLE reserved (n int)' });
          await driver.execute({
            sql: `CREATE FUNCTION reserve(n int) RETURNS int LANGUAGE plpgsql AS
              $$ BEGIN INSERT INTO reserved VALUES (n); RETURN 1 / (950 - n); END $$`,
          });

          expect(
            await loop(
              driver,
              { sql: 'SELECT n, reserve(n) FROM generate_series(1, 2000) n' },
              940,
            ),
          ).toEqual({ ...failure, rows: 940, last: '940' });
          expect(await loop(driver, { sql: 'SELECT n FROM reserved' })).toMatchObject({ rows: 0 });

          await driver.execute({ sql: 'DROP FUNCTION reserve; DROP TABLE reserved' });
        },
        timeouts.databaseOperation,
      );

      it(
        'does not keep the end of its transaction waiting, which reports the error as its cause',
        async () => {
          open(cursor);
          const connection = await driver.acquireConnection();
          const transaction = await connection.beginTransaction();
          const rows = transaction
            .query<Row>({ sql: SELECT_FAILING_AT_950 })
            [Symbol.asyncIterator]();
          for (let read = 0; read < 940; read++) await rows.next();

          await expect(transaction.commit()).rejects.toMatchObject({
            code: 'DRIVER.TRANSACTION_ROLLED_BACK',
            cause: { sqlState: '22012' },
          });
          expect(await rows.next()).toMatchObject({ value: { n: '941' } });
          await expect(rows.return?.()).rejects.toMatchObject({ sqlState: '22012' });

          expect(await loop(connection, { sql: selectNumbers(3) })).toMatchObject({ rows: 3 });
          await connection.release();
        },
        timeouts.databaseOperation,
      );
    },
  );
});
