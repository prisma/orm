import type {
  PreparedStatementHandle,
  SqlConnection,
  SqlExecuteRequest,
  SqlQueryable,
  SqlTransaction,
} from '@internal/sql-relational-core/ast';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import Cursor from 'pg-cursor';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { executeSql, queryRows } from './sql-queryable-test-utils';

const INSERT = 'INSERT INTO items VALUES (1)';

function preparedHandle(): PreparedStatementHandle {
  let name: unknown;
  return {
    get: () => name,
    set: (value) => {
      name = value;
    },
  };
}

async function all(on: SqlQueryable, request: SqlExecuteRequest) {
  const answer = on.queryAll?.(request);
  if (answer === undefined) throw new Error('queryAll() declined');
  return answer;
}

const sends = {
  execute: (on: SqlQueryable) => executeSql(on, INSERT),
  query: (on: SqlQueryable) => queryRows(on, `${INSERT} RETURNING value`),
  queryAll: (on: SqlQueryable) => all(on, { sql: `${INSERT} RETURNING value` }),
};

describe.each(['buffered', 'cursor'] as const)(
  'a statement sent before its transaction ends, %s',
  (mode) => {
    // The driver answers with every row at once only without a cursor.
    const methods = (['execute', 'query', 'queryAll'] as const).filter(
      (method) => mode === 'buffered' || method !== 'queryAll',
    );
    let database: Awaited<ReturnType<typeof createDevDatabase>>;
    let client: pg.Client;
    let driver: ReturnType<typeof createBoundDriverFromBinding>;
    let connection: SqlConnection;

    beforeAll(async () => {
      database = await createDevDatabase();
      client = new pg.Client({ connectionString: database.connectionString });
      driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: true },
        { disabled: mode === 'buffered' },
      );
      await executeSql(driver, 'CREATE TABLE items (value int)');
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      await driver.close();
      await database.close();
    }, timeouts.spinUpPpgDev);

    beforeEach(async () => {
      connection = await driver.acquireConnection();
      await executeSql(connection, 'DELETE FROM items');
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await connection.release();
    });

    const stored = () => queryRows<{ value: string }>(connection, 'SELECT value FROM items');

    describe.each(methods)('%s()', (method) => {
      const send = sends[method];

      it(
        'is rolled back by the ROLLBACK called after it',
        async () => {
          const tx = await connection.beginTransaction();
          const sent = send(tx);
          await tx.rollback();
          await sent;

          expect(await stored()).toEqual([]);
        },
        timeouts.databaseOperation,
      );

      it(
        'is rolled back when it was sent on the connection of the transaction',
        async () => {
          const tx = await connection.beginTransaction();
          const sent = send(connection);
          await tx.rollback();
          await sent;

          expect(await stored()).toEqual([]);
        },
        timeouts.databaseOperation,
      );

      it(
        'is rolled back by the ROLLBACK TO SAVEPOINT called after it',
        async () => {
          const tx = await connection.beginTransaction();
          const savepoint = await tx.savepoint('sp_1');
          const sent = send(savepoint);
          await savepoint.rollback();
          await sent;
          await tx.commit();

          expect(await stored()).toEqual([]);
        },
        timeouts.databaseOperation,
      );
    });

    it.each(methods)(
      'is not sent again after the ROLLBACK when the server no longer knows its prepared statement, for %s()',
      async (method) => {
        const request = {
          sql: method === 'execute' ? INSERT : `${INSERT} RETURNING value`,
          preparedStatementHandle: preparedHandle(),
        };
        const send = async (on: SqlTransaction | SqlConnection) => {
          if (method === 'execute') return on.execute(request);
          if (method === 'queryAll') {
            return expect(await all(on, request)).toEqual({ columns: ['value'], rows: [['1']] });
          }
          for await (const row of on.query(request)) expect(row).toEqual({ value: '1' });
          return undefined;
        };
        await send(connection);
        await executeSql(connection, 'DEALLOCATE ALL');
        await executeSql(connection, 'DELETE FROM items');

        const tx = await connection.beginTransaction();
        const sent = expect(send(tx)).rejects.toMatchObject({ sqlState: '26000' });
        await tx.rollback();
        await sent;
        expect(await stored()).toEqual([]);

        const next = await connection.beginTransaction();
        await send(next);
        await next.commit();
        expect(await stored()).toEqual([{ value: '1' }]);
      },
      timeouts.databaseOperation,
    );

    it.runIf(mode === 'cursor')(
      'is not sent without a cursor after the ROLLBACK, whenever that is called, when the client cannot open one',
      async () => {
        const query = client.query.bind(client);
        vi.spyOn(client, 'query').mockImplementation(((config: unknown, ...rest: unknown[]) => {
          if (config instanceof Cursor) throw new TypeError('cursors are not supported');
          return Reflect.apply(query, client, [config, ...rest]);
        }) as typeof client.query);

        const outcomes = new Set<unknown>();
        for (let steps = 0; steps < 40; steps++) {
          const tx = await connection.beginTransaction();
          const sent = sends.query(tx).then(
            () => 'sent without a cursor',
            (error: Error) => error.message,
          );
          for (let step = 0; step < steps; step++) await undefined;
          await tx.rollback();
          outcomes.add(await sent);
        }
        vi.restoreAllMocks();

        expect(await stored()).toEqual([]);
        expect(outcomes).toEqual(new Set(['cursors are not supported', 'sent without a cursor']));
      },
      timeouts.databaseOperation,
    );
  },
);
