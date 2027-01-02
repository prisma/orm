import type { SqlConnection, SqlTransaction } from '@internal/sql-relational-core/ast';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { executeSql, queryRows } from './sql-queryable-test-utils';

const CLOSED = { code: 'RUNTIME.TRANSACTION_CLOSED' };
const numbers = (count: number) => `SELECT n FROM generate_series(1, ${count}) n`;

type Row = { n: string };

describe('beside a transaction whose end closes half-read queries', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let client: pg.Client;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);
  afterAll(() => database.close(), timeouts.spinUpPpgDev);
  beforeEach(() => {
    client = new pg.Client({ connectionString: database.connectionString });
  });

  it.each(['commit', 'rollback', 'a savepoint'] as const)(
    'a query sent on the driver, outside the transaction, gets all its rows on the one client they share: %s',
    async (end) => {
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: true },
        { batchSize: 2 },
      );
      const connection = await driver.acquireConnection();
      const transaction = await connection.beginTransaction();
      const ending = end === 'a savepoint' ? await transaction.savepoint('sp_1') : transaction;
      const seen: string[] = [];
      const reading = (async () => {
        for await (const { n } of driver.query<Row>({ sql: numbers(9) })) {
          seen.push(n);
          await new Promise((resolve) => setImmediate(resolve));
        }
      })();
      while (seen.length === 0) await new Promise((resolve) => setImmediate(resolve));

      await (end === 'rollback' ? ending.rollback() : ending.commit());
      await reading;

      expect(seen).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
      if (ending !== transaction) await transaction.commit();
      await connection.release();
      await driver.close();
    },
    timeouts.databaseOperation,
  );

  it(
    'leaves nothing on the connection for a query that its caller has dropped',
    async () => {
      const pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: true },
        { batchSize: 2 },
      );
      const listeners: number[] = [];
      for (let round = 0; round < 12; round++) {
        const connection = await driver.acquireConnection();
        const transaction = await connection.beginTransaction();
        await transaction
          .query<Row>({ sql: numbers(9) })
          [Symbol.asyncIterator]()
          .next();
        await transaction.commit();
        await connection.release();
        const pooled = await pool.connect();
        listeners.push(pooled.listenerCount('end'));
        pooled.release();
      }

      expect(new Set(listeners).size).toBe(1);
      await driver.close();
    },
    timeouts.databaseOperation,
  );
});

describe.each(['pool', 'client'] as const)(
  'a transaction on a %s that ends while a query in it is half read through a cursor',
  (kind) => {
    let database: Awaited<ReturnType<typeof createDevDatabase>>;
    let driver: ReturnType<typeof createBoundDriverFromBinding>;
    let connection: SqlConnection;
    let transaction: SqlTransaction;

    beforeAll(async () => {
      database = await createDevDatabase();
      const { connectionString } = database;
      driver = createBoundDriverFromBinding(
        kind === 'pool'
          ? { kind: 'pgPool', pool: new pg.Pool({ connectionString, max: 1 }), ownedByDriver: true }
          : { kind: 'pgClient', client: new pg.Client({ connectionString }), ownedByDriver: true },
        { batchSize: 2 },
      );
      await executeSql(driver, 'CREATE TABLE items (value int)');
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      await driver.close();
      await database.close();
    }, timeouts.spinUpPpgDev);

    beforeEach(async () => {
      await executeSql(driver, 'DELETE FROM items');
      connection = await driver.acquireConnection();
      transaction = await connection.beginTransaction();
    });

    afterEach(() => connection.release());

    const stored = async () =>
      (
        await queryRows<{ value: string }>(connection, 'SELECT value FROM items ORDER BY value')
      ).map(({ value }) => value);
    const read = (on: SqlTransaction, sql: string) =>
      on.query<Row>({ sql })[Symbol.asyncIterator]();
    const insert = (on: SqlTransaction, value: number) =>
      executeSql(on, `INSERT INTO items VALUES (${value})`);

    async function readAll(rows: AsyncIterable<Row>, into: string[]): Promise<void> {
      for await (const { n } of rows) into.push(n);
    }

    describe.each(['commit', 'rollback'] as const)('by %s()', (end) => {
      it(
        'does not wait for the caller, and a later read rejects instead of ending',
        async () => {
          await insert(transaction, 1);
          const rows = read(transaction, numbers(9));
          expect(await rows.next()).toEqual({ done: false, value: { n: '1' } });

          await transaction[end]();

          const left: string[] = [];
          await expect(readAll({ [Symbol.asyncIterator]: () => rows }, left)).rejects.toMatchObject(
            CLOSED,
          );
          expect(left).toEqual(['2']);
          expect(await stored()).toEqual(end === 'commit' ? ['1'] : []);
        },
        timeouts.databaseOperation,
      );

      it(
        'ends a loop that runs beside it with the same error',
        async () => {
          const seen: string[] = [];
          const loop = readAll(transaction.query<Row>({ sql: numbers(5000) }), seen);
          const refused = expect(loop).rejects.toMatchObject(CLOSED);
          await new Promise((resolve) => setTimeout(resolve, 5));

          await transaction[end]();
          await refused;

          expect(seen.length).toBeLessThan(5000);
          expect(await stored()).toEqual([]);
        },
        timeouts.databaseOperation,
      );

      it(
        'leaves a result readable that had arrived whole, as without a cursor',
        async () => {
          const rows = read(transaction, 'SELECT 1 AS n');
          await rows.next();
          await transaction[end]();
          expect(await rows.next()).toEqual({ done: true, value: undefined });
        },
        timeouts.databaseOperation,
      );

      it(
        'does the same for a savepoint, and the transaction goes on',
        async () => {
          const savepoint = await transaction.savepoint('sp_1');
          await insert(savepoint, 1);
          const rows = read(savepoint, numbers(9));
          await rows.next();
          await rows.next();

          await savepoint[end]();
          await insert(transaction, 2);
          await expect(rows.next()).rejects.toMatchObject(CLOSED);
          await transaction.commit();

          expect(await stored()).toEqual(end === 'commit' ? ['1', '2'] : ['2']);
        },
        timeouts.databaseOperation,
      );
    });

    it(
      'still runs the statements sent before the end, and they are stored with it',
      async () => {
        const rows = read(transaction, numbers(9));
        await rows.next();
        const written = insert(transaction, 1);
        const returning = read(
          transaction,
          'INSERT INTO items SELECT n FROM generate_series(2, 9) n RETURNING value AS n',
        ).next();

        await transaction.commit();

        await written;
        expect(await returning).toEqual({ done: false, value: { n: '2' } });
        expect(await stored()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
      },
      timeouts.databaseOperation,
    );

    it(
      'keeps the error of a statement that fails while the transaction ends',
      async () => {
        const failing = expect(read(transaction, 'SELECT 1 / 0 AS n').next()).rejects.toMatchObject(
          {
            sqlState: '22012',
          },
        );
        await expect(transaction.commit()).rejects.toMatchObject({
          code: 'DRIVER.TRANSACTION_ROLLED_BACK',
          cause: { sqlState: '22012' },
        });
        await failing;
      },
      timeouts.databaseOperation,
    );

    it(
      'lets a caller stop reading after the end without touching the next transaction',
      async () => {
        const rows = read(transaction, numbers(9));
        await rows.next();
        await transaction.commit();
        const next = await connection.beginTransaction();
        await insert(next, 1);
        const nextRows = read(next, numbers(9));
        await nextRows.next();

        await rows.return?.();

        await nextRows.next();
        expect(await nextRows.next()).toEqual({ done: false, value: { n: '3' } });
        await nextRows.return?.();
        await next.commit();
        expect(await stored()).toEqual(['1']);
      },
      timeouts.databaseOperation,
    );
  },
);
