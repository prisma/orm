import type {
  SqlConnection,
  SqlQueryable,
  SqlTransaction,
} from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type DriverReadMode,
  executeSql,
  loggedAsCause,
  openDevDriver,
  preparedStatementHandle,
  queryRows,
  queryRowsInMode,
} from './sql-queryable-test-utils';

const divideByZero = 'SELECT 1 / 0';
const missingTable = 'INSERT INTO missing VALUES (1)';

const rolledBackBecauseOf = (sqlState: string) => ({
  code: 'DRIVER.TRANSACTION_ROLLED_BACK',
  cause: { sqlState },
});

const failingStatements: Record<string, (on: SqlQueryable, mode: DriverReadMode) => unknown> = {
  query: (on, mode) => queryRowsInMode(on, mode, divideByZero),
  execute: (on) => executeSql(on, divideByZero),
  'prepared execute': (on) =>
    on.execute({ sql: divideByZero, preparedStatementHandle: preparedStatementHandle() }),
  explain: (on) => on.explain?.({ sql: divideByZero }),
};

const sendingMethods: Record<
  string,
  (on: SqlQueryable, mode: DriverReadMode, sql: string) => Promise<unknown>
> = {
  execute: (on, _mode, sql) => executeSql(on, sql),
  query: (on, mode, sql) => queryRowsInMode(on, mode, sql),
};

describe.each([
  ['pgPool', 'whole result'],
  ['pgPool', 'buffered'],
  ['pgPool', 'cursor'],
  ['pgPool', 'named cursor'],
  ['pgClient', 'whole result'],
  ['pgClient', 'buffered'],
  ['pgClient', 'cursor'],
  ['pgClient', 'named cursor'],
] as const)('commit of an aborted transaction on a %s driver with %s reads', (binding, mode) => {
  let dev: Awaited<ReturnType<typeof openDevDriver>>;
  let connection: SqlConnection;

  const insert = (on: SqlQueryable, value: number) =>
    executeSql(on, `INSERT INTO items VALUES (${value})`);
  const values = () => queryRows(connection, 'SELECT value FROM items ORDER BY value');
  const fail = async (on: SqlQueryable, sql: string, sqlState: string) => {
    await expect(executeSql(on, sql)).rejects.toMatchObject({ sqlState });
  };

  const inTransaction = async (work: (tx: SqlTransaction) => Promise<unknown>) => {
    const tx = await connection.beginTransaction();
    await insert(tx, 1);
    await work(tx);
    await tx.commit();
  };

  beforeAll(async () => {
    dev = await openDevDriver(binding, mode);
    connection = await dev.driver.acquireConnection();
    await executeSql(connection, 'CREATE TABLE items (value int)');
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await connection.release();
    await dev.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await executeSql(connection, 'DELETE FROM items');
  });

  it.each(Object.entries(failingStatements))(
    'rejects with the error of a failed %s as cause, and the next transaction commits',
    async (_route, failingStatement) => {
      const run = inTransaction(async (tx) => {
        await expect(failingStatement(tx, mode)).rejects.toMatchObject({ sqlState: '22012' });
        await fail(tx, 'SELECT 1', '25P02');
      });

      await expect(run).rejects.toMatchObject(rolledBackBecauseOf('22012'));
      expect(await values()).toEqual([]);

      await inTransaction((tx) => insert(tx, 2));
      expect(await values()).toEqual([{ value: '1' }, { value: '2' }]);
    },
  );

  it('explains what happened and what to do', async () => {
    const fix =
      'Let the error of the failed statement reject the transaction, or run a statement that may fail in a nested transaction (a savepoint), for example with tx.transaction(), and catch its error outside it.';
    const error: unknown = await inTransaction((tx) => fail(tx, divideByZero, '22012')).catch(
      (refused: unknown) => refused,
    );
    expect(error).toMatchObject({
      message: `PostgreSQL rolled back the transaction instead of committing it, because an earlier statement in it failed. Nothing the transaction wrote was saved. ${fix}`,
      why: 'An earlier statement in the transaction failed, and PostgreSQL then stores nothing of the transaction.',
      fix,
      nextActions: [{ kind: 'user-choice', label: fix }],
    });
    expect(loggedAsCause(error)).toContain("label: 'Let the error of the failed statement");
  });

  it('names the failure of a statement sent on the connection', async () => {
    const run = inTransaction(() => fail(connection, divideByZero, '22012'));
    await expect(run).rejects.toMatchObject(rolledBackBecauseOf('22012'));
  });

  it('keeps the first failure when a later statement fails with another error', async () => {
    const run = inTransaction(async (tx) => {
      await fail(tx, divideByZero, '22012');
      await fail(tx, 'NOT SQL', '42601');
    });
    await expect(run).rejects.toMatchObject(rolledBackBecauseOf('22012'));
  });

  it('skips a failure from before the transaction', async () => {
    await fail(connection, missingTable, '42P01');
    const tx = await connection.beginTransaction();
    await fail(tx, divideByZero, '22012');
    await expect(tx.commit()).rejects.toMatchObject(rolledBackBecauseOf('22012'));
  });

  it('names a failure with a connection SQLSTATE that left the session open', async () => {
    const run = inTransaction(async (tx) => {
      await fail(
        tx,
        "DO $$ BEGIN RAISE EXCEPTION 'remote down' USING ERRCODE = '08006'; END $$",
        '08006',
      );
      await fail(tx, 'NOT SQL', '42601');
    });
    await expect(run).rejects.toMatchObject(rolledBackBecauseOf('08006'));
  });

  it('names the failure of a savepoint statement', async () => {
    const run = inTransaction(async (tx) => {
      const savepoint = await tx.savepoint('sp_1');
      await savepoint.commit();
      await expect(savepoint.rollback()).rejects.toMatchObject({ sqlState: '3B001' });
    });
    await expect(run).rejects.toMatchObject(rolledBackBecauseOf('3B001'));
  });

  it('skips a failure that a savepoint rollback recovered from', async () => {
    const run = inTransaction(async (tx) => {
      const savepoint = await tx.savepoint('sp_1');
      await fail(savepoint, missingTable, '42P01');
      await savepoint.rollback();
      await fail(tx, divideByZero, '22012');
    });
    await expect(run).rejects.toMatchObject(rolledBackBecauseOf('22012'));
  });

  it.each(Object.entries(sendingMethods))(
    'skips a failure that a hand-written ROLLBACK TO SAVEPOINT sent with %s recovered from',
    async (_method, send) => {
      const run = inTransaction(async (tx) => {
        await executeSql(tx, 'SAVEPOINT mine');
        await fail(tx, missingTable, '42P01');
        await send(tx, mode, 'ROLLBACK TO SAVEPOINT mine');
        await fail(tx, divideByZero, '22012');
      });
      await expect(run).rejects.toMatchObject(rolledBackBecauseOf('22012'));
    },
  );

  it.each(
    Object.entries(sendingMethods).flatMap(([method, send]) =>
      ['', '-- nothing'].map((sql) => ({ method, send, sql })),
    ),
  )(
    'keeps the failure when $method sends the empty statement "$sql" after it',
    async ({ send, sql }) => {
      const run = inTransaction(async (tx) => {
        await fail(tx, divideByZero, '22012');
        await send(tx, mode, sql).catch(() => undefined);
      });
      await expect(run).rejects.toMatchObject(rolledBackBecauseOf('22012'));
    },
  );

  it('commits when a savepoint rollback recovered from the only failure', async () => {
    await inTransaction(async (tx) => {
      const savepoint = await tx.savepoint('sp_1');
      await fail(savepoint, missingTable, '42P01');
      await savepoint.rollback();
    });
    expect(await values()).toEqual([{ value: '1' }]);
  });
});
