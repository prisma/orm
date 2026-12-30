import { timeouts } from '@repo/test-utils';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import {
  type Driver,
  describeOnPostgres,
  HOLD,
  heldBeginState,
  refusals,
} from './held-begin-harness';

describeOnPostgres('a held BEGIN whose answers are not those of PostgreSQL', (t) => {
  const { open, insert, stored, noOpenTransaction } = t;

  it.each(['pool', 'client'] as const)(
    'fails and closes the connection when the server does not confirm the BEGIN, and does not promise that nothing was stored, on a %s',
    async (kind) => {
      const driver = open(kind);
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      t.proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT',
        why: expect.stringContaining('a connection pooler between the driver and the server'),
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'If the statement writes or commits, wait until the server has finished it, and check what was stored, before you run the work again.',
          },
          { kind: 'edit-file', label: expect.stringContaining('client.query.bind(client)') },
        ],
        message: expect.stringContaining('may have been stored'),
      });

      expect(Reflect.get(tx, heldBeginState)).toBe('start-failed-first-statement-may-be-stored');
      await expect(tx.commit()).rejects.toMatchObject(refusals['unexpected answers']);
      await connection.destroy();
      await noOpenTransaction();
      if (kind === 'pool') await driver.execute(insert('next'));
      else {
        await expect(driver.execute(insert('next'))).rejects.toMatchObject({
          code: 'DRIVER.NOT_CONNECTED',
        });
      }
    },
    timeouts.databaseOperation,
  );

  it(
    'says so also when the connection it closes ends before the error reaches the caller',
    async () => {
      const client = new pg.Client({ connectionString: t.proxy.url, application_name: t.table });
      t.cleanups.push(() => client.end().catch(() => undefined));
      await client.connect();
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      t.proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });
      const stream: { destroy(): unknown } = Reflect.get(client, 'connection').stream;
      const destroy = stream.destroy.bind(stream);
      stream.destroy = () => {
        client.emit('end');
        return destroy();
      };

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT',
      });
      expect(Reflect.get(tx, heldBeginState)).toBe('start-failed-first-statement-may-be-stored');
      await connection.destroy();
    },
    timeouts.databaseOperation,
  );

  it(
    'closes a client the application supplied when the server does not confirm the BEGIN',
    async () => {
      const client = new pg.Client({ connectionString: t.proxy.url, application_name: t.table });
      t.cleanups.push(() => client.end().catch(() => undefined));
      await client.connect();
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      t.proxy.interfere({ text: 'BEGIN', does: 'drop the answer to BEGIN' });

      await expect(tx.execute(insert('a'))).rejects.toMatchObject({
        code: 'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT',
        message: expect.stringContaining('closed the connection'),
      });
      await connection.destroy();
      await driver.close();

      await expect(client.query('SELECT 1 AS one')).rejects.toThrow();
      await noOpenTransaction();
    },
    timeouts.databaseOperation,
  );

  describe('with a later version of pg', () => {
    const config = () => ({ connectionString: t.proxy.url, application_name: t.table });

    function withConnections(change: (connection: pg.Connection) => void): Driver {
      const pool = new pg.Pool({ ...config(), max: 1 });
      pool.on('connect', (client) => {
        change(Reflect.get(client, 'connection'));
      });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: true },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      t.cleanups.push(() => driver.close());
      return driver;
    }

    function sendsTheTwoApart(connection: pg.Connection): void {
      const execute = connection.execute.bind(connection);
      let first = true;
      connection.execute = (config, more) => {
        execute(config, more);
        if (first && more) {
          first = false;
          connection.sync();
        }
      };
    }

    it(
      'that lacks a method the message needs, the BEGIN goes separately',
      async () => {
        let hidden = false;
        const driver = withConnections((connection) => {
          const execute = connection.execute;
          Object.defineProperty(connection, 'execute', {
            configurable: true,
            get: () => (hidden ? undefined : execute),
          });
        });
        const connection = await driver.acquireConnection();
        hidden = true;
        const tx = await connection.beginTransaction(HOLD);
        hidden = false;
        await tx.execute(insert('a'));
        await tx.commit();
        await connection.release();

        expect(t.proxy.sent().filter((words) => words !== 'SELECT')).toEqual([
          'BEGIN',
          'INSERT',
          'COMMIT',
        ]);
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );

    it(
      'that sends the two apart, the write fails and the connection is closed, because each later answer would go to the wrong statement',
      async () => {
        const driver = withConnections(sendsTheTwoApart);
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);

        await expect(tx.execute(insert('a'))).rejects.toMatchObject({
          code: 'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT',
          message: expect.stringContaining('no answer to the statement'),
        });

        await expect(tx.commit()).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        await connection.destroy();
        await noOpenTransaction();
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );

    it(
      'that sends the two apart, a client the application supplied is closed too, so its next query fails instead of getting the answer to another statement',
      async () => {
        const client = new pg.Client(config());
        t.cleanups.push(() => client.end().catch(() => undefined));
        sendsTheTwoApart(Reflect.get(client, 'connection'));
        await client.connect();
        const driver = createBoundDriverFromBinding(
          { kind: 'pgClient', client, ownedByDriver: false },
          { disabled: true },
          { allowBeginWithFirstStatement: true },
        );
        const connection = await driver.acquireConnection();
        const tx = await connection.beginTransaction(HOLD);

        await expect(tx.execute(insert('a'))).rejects.toMatchObject({
          code: 'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT',
        });
        await connection.destroy();
        await driver.close();

        await expect(client.query('SELECT 1 AS one')).rejects.toThrow();
        await noOpenTransaction();
        expect(await stored()).toEqual([]);
      },
      timeouts.databaseOperation,
    );
  });
});
