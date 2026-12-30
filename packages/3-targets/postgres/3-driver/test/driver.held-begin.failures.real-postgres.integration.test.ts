import { setTimeout as sleep } from 'node:timers/promises';
import { type Interference, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { describeOnPostgres, HOLD, heldBeginState, refusals } from './held-begin-harness';
import { queryRows, timedOut } from './sql-queryable-test-utils';

describeOnPostgres('a held BEGIN when something fails', (t) => {
  const { open, insert, stored, noOpenTransaction } = t;

  describe.each(['pool', 'client'] as const)('when something fails, on a %s', (kind) => {
    const failures: Record<
      string,
      {
        readonly interference?: Interference;
        readonly value?: unknown;
        readonly config?: pg.PoolConfig;
        readonly error: Record<string, unknown>;
        readonly startFailed: boolean;
      }
    > = {
      'the server refuses the statement': {
        value: 'refused',
        error: { sqlState: '23514' },
        startFailed: false,
      },
      'pg cannot convert a parameter': {
        value: {
          toPostgres() {
            throw new Error('no conversion');
          },
        },
        error: { message: 'no conversion' },
        startFailed: false,
      },
      'query_timeout ends the wait, and the ROLLBACK is answered in time': {
        interference: { text: 'BEGIN', does: 'hold back', millis: 1200 },
        config: { query_timeout: 1000 },
        error: timedOut,
        startFailed: false,
      },
      'the server refuses the BEGIN': {
        interference: { text: 'BEGIN', does: 'replace', into: 'BEGUN' },
        error: { sqlState: '42601' },
        startFailed: true,
      },
      'the connection is lost before the server gets the message': {
        interference: { text: 'BEGIN', does: 'cut before the server gets it' },
        error: { name: 'SqlConnectionError' },
        startFailed: true,
      },
      'the connection is lost before the client gets the answer': {
        interference: { text: 'BEGIN', does: 'cut before the client gets the answer' },
        error: { name: 'SqlConnectionError' },
        startFailed: true,
      },
    };

    it.each(Object.entries(failures))(
      '%s',
      async (_, { interference, value = 'a', config, error, startFailed }) => {
        const driver = open(kind, config === undefined ? {} : { config });
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        t.proxy.reset();
        if (interference !== undefined) t.proxy.interfere(interference);

        await expect(tx.execute(insert(value))).rejects.toMatchObject(error);

        expect(Reflect.get(tx, heldBeginState)).toBe(
          startFailed ? 'start-failed-nothing-stored' : 'start-not-failed',
        );
        if (startFailed) {
          const refused = refusals['begin failed'];
          // On a lost connection, a statement gets the error of the connection, with the refusal as its cause.
          const refusedStatement =
            error['name'] === 'SqlConnectionError'
              ? { name: 'SqlConnectionError', message: refused.message, cause: refused }
              : refused;
          await expect(tx.execute(insert('b'))).rejects.toMatchObject(refusedStatement);
          await expect(connection.execute(insert('b'))).rejects.toMatchObject(refusedStatement);
          await expect(tx.commit()).rejects.toMatchObject(refused);
          await connection.destroy();
        } else {
          await tx.rollback();
          await connection.release();
        }
        await noOpenTransaction();
        expect(await stored()).toEqual([]);

        const next = driver.execute(insert('next'));
        if (kind === 'client' && startFailed) {
          await expect(next).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        } else {
          await next;
          expect(await stored()).toEqual(['next']);
        }
      },
      timeouts.databaseOperation,
    );

    it(
      'the BEGIN goes separately before a cursor, and query_timeout ends the wait for it',
      async () => {
        const driver = open(kind, { cursor: true, config: { query_timeout: 300 } });
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        t.proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });

        await expect(queryRows(tx, 'SELECT 1 AS n')).rejects.toMatchObject(timedOut);

        expect(Reflect.get(tx, heldBeginState)).toBe('start-failed-nothing-stored');
        await expect(tx.execute(insert('b'))).rejects.toMatchObject(
          refusals['may hold transaction'],
        );
        await connection.release();
        await sleep(300);
        await noOpenTransaction();
        expect(t.proxy.sent()).toEqual(['BEGIN']);
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );
  });

  it.each(['pool', 'client'] as const)(
    'when query_timeout ends the wait for it and the server refuses it later, no further statement runs outside the transaction, on a %s',
    async (kind) => {
      const driver = open(kind, { config: { query_timeout: 1000 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      t.proxy.interfere({ text: 'BEGIN', does: 'replace', into: 'BEGUN', millis: 1200 });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject(timedOut);
      const refused = refusals['may hold transaction'];
      await expect(tx.execute(insert('b'))).rejects.toMatchObject(refused);
      await expect(connection.execute(insert('c'))).rejects.toMatchObject(refused);
      await expect(tx.commit()).rejects.toMatchObject(refused);
      await tx.rollback();
      await connection.release();

      await driver.execute(insert('next'));
      expect(await stored()).toEqual(['next']);
    },
    timeouts.databaseOperation,
  );

  it.each(['pool', 'client'] as const)(
    'counts as a failed start when neither it nor the ROLLBACK after it is answered in time, on a %s',
    async (kind) => {
      const driver = open(kind, { config: { query_timeout: 200 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      t.proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 700 });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject(timedOut);
      expect(Reflect.get(tx, heldBeginState)).toBe('start-not-failed');
      await expect(tx.rollback()).rejects.toMatchObject(timedOut);

      expect(Reflect.get(tx, heldBeginState)).toBe('start-failed-nothing-stored');
      await expect(tx.execute(insert('b'))).rejects.toMatchObject(refusals['may hold transaction']);
      await connection.release();
      await sleep(600);
      await noOpenTransaction();
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );

  it(
    'a connection released without a rollback after such a timeout does not reach the next caller',
    async () => {
      const driver = open('pool', { config: { query_timeout: 300 } });
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      t.proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });
      await expect(tx.execute(insert('a'))).rejects.toThrow('Query read timeout');

      await connection.release();

      await driver.execute(insert('next'));
      expect(await stored()).toEqual(['next']);
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  describe('on a client that the application supplied', () => {
    async function supplied(config: pg.ClientConfig = {}) {
      const client = new pg.Client({
        connectionString: t.proxy.url,
        application_name: t.table,
        ...config,
      });
      await client.connect();
      t.cleanups.push(() => client.end().catch(() => undefined));
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      return { client, connection, tx: await connection.beginTransaction(HOLD) };
    }

    const storesWritesOfTheApplication = async (client: pg.Client) => {
      await client.query({
        text: `INSERT INTO ${t.table} (value) VALUES ('by the application')`,
        query_timeout: timeouts.databaseOperation,
      } as pg.QueryConfig);
      expect(await stored()).toEqual(['by the application']);
      await noOpenTransaction();
    };

    it.each([
      ['together with the first statement', 'BEGIN+INSERT'],
      ['by itself, before a statement without parameters', 'BEGIN'],
    ])(
      'a BEGIN that went %s and timed out after destroy() leaves no transaction open',
      async (how, sent) => {
        const { client, connection, tx } = await supplied({ query_timeout: 200 });
        t.proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 400 });
        const first = tx
          .execute(
            how.startsWith('together')
              ? insert('lost')
              : { sql: `INSERT INTO ${t.table} (value) VALUES ('lost')` },
          )
          .catch((error: unknown) => error);
        await vi.waitFor(() => expect(t.proxy.sent()).toEqual([sent]));

        await connection.destroy();

        const refused = await first;
        expect(refused).toMatchObject({ name: 'SqlConnectionError' });
        expect(refused).not.toHaveProperty('code');
        await sleep(400);
        await storesWritesOfTheApplication(client);
      },
      timeouts.databaseOperation,
    );

    it(
      'destroy() resolves while the message with the BEGIN has no answer and no time limit',
      async () => {
        const { client, connection, tx } = await supplied();
        t.proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 600 });
        const first = tx.execute(insert('lost')).catch(() => 'rejected');
        await vi.waitFor(() => expect(t.proxy.sent()).toEqual(['BEGIN+INSERT']));

        const destroyed = connection.destroy().then(() => 'destroyed');

        expect(await Promise.race([destroyed, first.then(() => 'answered')])).toBe('destroyed');
        await storesWritesOfTheApplication(client);
      },
      timeouts.databaseOperation,
    );

    it.each(['BEGIN', 'INSERT', 'ROLLBACK'])(
      'a query() that throws at once for %s rejects the statement and lets destroy() resolve',
      async (refusedText) => {
        const { client, connection, tx } = await supplied();
        const query = client.query.bind(client);
        const failure = new Error('thrown at once');
        const textOf = (config: unknown) =>
          typeof config === 'object' && config !== null && 'text' in config ? config.text : config;
        Object.assign(client, {
          query: (config: string) => {
            if (String(textOf(config)).startsWith(refusedText)) throw failure;
            return query(config);
          },
        });

        const first = tx.execute(insert('lost'));
        if (refusedText === 'ROLLBACK') {
          await first;
          await expect(tx.rollback()).rejects.toBe(failure);
        } else await expect(first).rejects.toBe(failure);
        await expect(connection.destroy()).resolves.toBeUndefined();

        Reflect.deleteProperty(client, 'query');
        if (refusedText === 'ROLLBACK') await client.query('ROLLBACK');
        await storesWritesOfTheApplication(client);
      },
      timeouts.databaseOperation,
    );
  });

  describe('when an application gives up its client while the message with the BEGIN runs', () => {
    it.each(['with the first statement', 'by itself, before a statement without parameters'])(
      'and the BEGIN went %s, a ROLLBACK follows and a later write of the application is stored',
      async (how) => {
        const client = new pg.Client({ connectionString: t.proxy.url, application_name: t.table });
        t.cleanups.push(() => client.end());
        const driver = createBoundDriverFromBinding(
          { kind: 'pgClient', client, ownedByDriver: false },
          { disabled: true },
          { allowBeginWithFirstStatement: true },
        );
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);
        t.proxy.interfere({ text: 'BEGIN', does: 'hold back', millis: 100 });
        const first = tx.execute(
          how === 'with the first statement'
            ? insert('lost')
            : { sql: `INSERT INTO ${t.table} (value) VALUES ('lost')` },
        );
        void first.catch(() => undefined);
        await vi.waitFor(() => expect(t.proxy.sent()).not.toEqual([]));

        await connection.destroy();
        await client.query(`INSERT INTO ${t.table} (value) VALUES ('kept')`);

        expect(await stored()).toEqual(['kept']);
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );
  });

  it(
    'a statement that pg never sent, because the server ended the connection, fails the start',
    async () => {
      const driver = open('pool');
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      await t.ask(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = '${t.table}'`,
      );

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({ name: 'SqlConnectionError' });

      expect(Reflect.get(tx, heldBeginState)).toBe('start-failed-nothing-stored');
      await connection.destroy();
      expect(await stored()).toEqual([]);
    },
    timeouts.databaseOperation,
  );
});
