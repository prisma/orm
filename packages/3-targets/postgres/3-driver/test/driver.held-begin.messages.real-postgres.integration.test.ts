import type { SqlConnection, SqlTransaction } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { describeOnPostgres, HOLD, preparedHandle } from './held-begin-harness';
import { queryRows } from './sql-queryable-test-utils';

describeOnPostgres('which message the held BEGIN goes in', (t) => {
  const { open, insert, stored, inTransaction } = t;

  describe.each(['pool', 'client'] as const)('on a %s', (kind) => {
    it(
      'goes with the first statement, in the first transaction of a client and in later ones',
      async () => {
        const driver = open(kind);
        await inTransaction(driver, async (tx) => {
          await tx.execute(insert('one'));
        });
        await inTransaction(driver, async (tx) => {
          await tx.execute(insert('two'));
          await tx.execute(insert('three'));
        });

        expect(
          t.proxy.sent(),
          'The BEGIN went separately. If pg has changed its query() method, change mayHavePatchedQuery to match.',
        ).toEqual(['BEGIN+INSERT', 'COMMIT', 'BEGIN+INSERT', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['one', 'two', 'three']);
      },
      timeouts.databaseOperation,
    );

    it(
      'goes with a first statement that reads, and gives its rows',
      async () => {
        const driver = open(kind);
        await inTransaction(driver, async (tx) => {
          expect(await queryRows(tx, 'SELECT $1::int AS n, $2::text AS t', [1, 'a'])).toEqual([
            { n: '1', t: 'a' },
          ]);
        });

        expect(t.proxy.sent()).toEqual(['BEGIN+SELECT', 'COMMIT']);
      },
      timeouts.databaseOperation,
    );

    it(
      'carries the isolation level',
      async () => {
        const driver = open(kind);
        await inTransaction(
          driver,
          async (tx) => {
            expect(
              await queryRows(tx, 'SELECT current_setting($1) AS level', ['transaction_isolation']),
            ).toEqual([{ level: 'serializable' }]);
          },
          { ...HOLD, isolationLevel: 'Serializable' },
        );

        expect(t.proxy.sent()[0]).toBe('BEGIN+SELECT');
      },
      timeouts.databaseOperation,
    );

    it.each(['commit', 'rollback'] as const)(
      'is never sent when %s() comes before any statement',
      async (end) => {
        const driver = open(kind);
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        await tx[end]();
        await connection.release();
        expect(t.proxy.sent()).toEqual([]);

        await driver.execute(insert('later'));

        expect(await stored()).toEqual(['later']);
      },
      timeouts.databaseOperation,
    );

    it(
      'is not sent for the next holder of a connection released with it',
      async () => {
        const driver = open(kind);
        const connection = await driver.acquireConnection();
        await connection.beginTransaction(HOLD);
        await connection.release();

        await driver.execute(insert('later'));

        expect(t.proxy.sent()).toEqual(['INSERT']);
        expect(await stored()).toEqual(['later']);
      },
      timeouts.databaseOperation,
    );
  });

  it(
    'leaves no open transaction behind on a direct driver whose connection is released before the first statement',
    async () => {
      const driver = open('client', { cursor: true });
      const connection = await driver.acquireConnection();
      await connection.beginTransaction(HOLD);
      await connection.release();

      await queryRows(driver, 'SELECT $1::int AS n', [1]);

      expect(t.proxy.sent()).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
    },
    timeouts.databaseOperation,
  );

  it(
    'keeps the transaction open for a direct driver whose connection is released while the first statement runs',
    async () => {
      const driver = open('client', { cursor: true });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      const write = tx.execute({
        sql: `INSERT INTO ${t.table} (value) SELECT $1 FROM pg_sleep(0.2)`,
        params: ['undone'],
      });
      await vi.waitFor(() => expect(t.proxy.sent()).toEqual(['BEGIN+INSERT+SELECT']));
      await connection.release();
      await write;

      await queryRows(driver, 'SELECT $1::int AS n', [1]);
      await tx.rollback();

      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );

  describe('goes first, by itself, before', () => {
    const paths: Record<
      string,
      {
        readonly cursor?: boolean;
        readonly sent: string;
        readonly run: (tx: SqlTransaction, connection: SqlConnection) => Promise<unknown>;
      }
    > = {
      'a write that returns rows through a cursor': {
        cursor: true,
        sent: 'INSERT',
        run: (tx) =>
          queryRows(tx, `INSERT INTO ${t.table} (value) VALUES ($1) RETURNING id`, ['a']),
      },
      'a write through a cursor on the connection': {
        cursor: true,
        sent: 'INSERT',
        run: (_, connection) =>
          queryRows(connection, `INSERT INTO ${t.table} (value) VALUES ($1) RETURNING id`, ['a']),
      },
      'a prepared statement': {
        sent: 'INSERT',
        run: (tx) => tx.execute({ ...insert('a'), preparedStatementHandle: preparedHandle() }),
      },
      'a statement without parameters': {
        sent: 'INSERT',
        run: (tx) => tx.execute({ sql: `INSERT INTO ${t.table} (value) VALUES ('a')` }),
      },
      'a savepoint': {
        sent: 'SAVEPOINT',
        run: async (tx) => (await tx.savepoint('sp_1')).execute(insert('a')),
      },
      'explain()': {
        sent: 'EXPLAIN+INSERT',
        run: (tx) => tx.explain?.(insert('a')) ?? Promise.reject(new Error('no explain')),
      },
    };

    it.each(Object.entries(paths))(
      '%s, and a failure after it undoes everything',
      async (_, { cursor = false, sent, run }) => {
        const driver = open('pool', { cursor });

        await expect(
          inTransaction(driver, async (tx, connection) => {
            await run(tx, connection);
            await tx.execute(insert('refused'));
          }),
        ).rejects.toMatchObject({ sqlState: '23514' });

        expect(t.proxy.sent().slice(0, 2)).toEqual(['BEGIN', sent]);
        expect(t.proxy.sent().at(-1)).toBe('ROLLBACK');
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );
  });

  it.each(['on the connection', 'on a direct driver'] as const)(
    'covers a statement sent %s and not on the transaction',
    async (where) => {
      const driver = open('client');

      await expect(
        inTransaction(driver, async (tx, connection) => {
          await (where === 'on the connection' ? connection : driver).execute(insert('a'));
          await tx.execute(insert('refused'));
        }),
      ).rejects.toMatchObject({ sqlState: '23514' });

      expect(t.proxy.sent()).toEqual(['BEGIN+INSERT', 'INSERT', 'ROLLBACK']);
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );

  it.each([
    ['released', false],
    ['ended', true],
  ] as const)(
    'is not left out of a transaction that is used after it was %s before its first statement',
    async (_, ends) => {
      const driver = open('pool');
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      if (ends) await tx.commit();
      else await connection.release();
      const refused = {
        code: 'DRIVER.NOT_CONNECTED',
        message: 'The transaction can no longer be used.',
        why: 'It was ended, or its connection was released, before its first statement. Its BEGIN was never sent, so a statement would run outside the transaction. Nothing of it is stored.',
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Begin a new transaction, and end it before you release its connection.',
          },
        ],
      };

      await expect(tx.execute(insert('a'))).rejects.toMatchObject(refused);
      await expect(queryRows(tx, 'SELECT 1 AS n')).rejects.toMatchObject(refused);
      await expect(tx.savepoint('sp')).rejects.toMatchObject(refused);
      await tx.rollback();

      expect(t.proxy.sent()).toEqual([]);
      if (ends) await connection.release();
      await driver.execute(insert('next'));
      expect(await stored()).toEqual(['next']);
    },
    timeouts.databaseOperation,
  );

  it(
    'is not replaced by the BEGIN of a second transaction on the same connection',
    async () => {
      const driver = open('pool');
      const connection = await driver.acquireConnection();
      const first = await connection.beginTransaction(HOLD);
      await connection.beginTransaction(HOLD);

      await first.execute(insert('a'));
      await first.commit();
      await connection.release();

      expect(t.proxy.sent()).toEqual(['BEGIN', 'BEGIN', 'INSERT', 'COMMIT']);
      expect(await stored()).toEqual(['a']);
    },
    timeouts.databaseOperation,
  );

  it(
    'goes once when two statements start together',
    async () => {
      const driver = open('pool');
      await inTransaction(driver, async (tx) => {
        await Promise.all([tx.execute(insert('a')), tx.execute(insert('b'))]);
      });

      expect(t.proxy.sent()).toEqual(['BEGIN+INSERT', 'INSERT', 'COMMIT']);
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  it.each([
    ['the driver was created without the option', { allowBeginWithFirstStatement: false }, HOLD],
    ['the caller did not ask for it', {}, {}],
  ])(
    'is sent by beginTransaction() when %s',
    async (_, options, start) => {
      const driver = open('pool', options);
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(start);
      expect(t.proxy.sent()).toEqual(['BEGIN']);
      await tx.rollback();
      await connection.release();
    },
    timeouts.databaseOperation,
  );

  it(
    'is sent by beginTransaction() on a client that is not one of our pg',
    async () => {
      const client = new pg.Client({ connectionString: t.proxy.url });
      await client.connect();
      t.cleanups.push(() => client.end());
      const standIn = {
        on: client.on.bind(client),
        query: client.query.bind(client),
        connect: async () => undefined,
        end: async () => undefined,
        _connected: true,
      };
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client: standIn as unknown as pg.Client, ownedByDriver: false },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      for (const value of ['a', 'b']) {
        t.proxy.clearSent();
        await inTransaction(driver, (tx) => tx.execute(insert(value)));
        expect(t.proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
      }
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  it(
    'goes with a first statement whose rows nobody reads, also on a client that reads through cursors',
    async () => {
      await inTransaction(open('pool', { cursor: true }), (tx) => tx.execute(insert('a')));

      expect(t.proxy.sent()).toEqual(['BEGIN+INSERT', 'COMMIT']);
      expect(await stored()).toEqual(['a']);
    },
    timeouts.databaseOperation,
  );
});
