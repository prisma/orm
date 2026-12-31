import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { SqlConnectionError } from '@internal/sql-errors';
import { timeouts } from '@repo/test-utils';
import { Client, Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePgClientError } from '../src/normalize-error';
import { hasLostConnection, hasStartedConnecting } from '../src/pg-client-state';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { queryRows } from './sql-queryable-test-utils';

let db: PGlite;
let server: PGLiteSocketServer;
let port: number;

beforeEach(async () => {
  db = await PGlite.create();
  server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
  await server.start();
  const address = server.getServerConn();
  port = Number(address.slice(address.lastIndexOf(':') + 1));
}, timeouts.spinUpPpgDev);

afterEach(async () => {
  await server.stop();
  await db.close();
}, timeouts.spinUpPpgDev);

function newClient(): Client {
  return new Client({ host: '127.0.0.1', port, database: 'postgres', user: 'postgres' });
}

describe('pg client connection state', () => {
  it("reads pg's own connection fields", async () => {
    const client = newClient();
    expect(client).toHaveProperty('_connected', false);
    expect(client).toHaveProperty('_connecting', false);
    expect(hasStartedConnecting(client)).toBe(false);

    const connecting = client.connect();
    expect(hasStartedConnecting(client)).toBe(true);
    await connecting;
    expect(client).toHaveProperty('_connected', true);
    expect(client).toHaveProperty('_ending', false);
    expect(client).toHaveProperty('_queryable', true);
    expect(hasStartedConnecting(client)).toBe(true);
    expect(hasLostConnection(client)).toBe(false);

    await client.end();
    expect(client).toHaveProperty('_ending', true);
    expect(hasLostConnection(client)).toBe(true);
  });

  it('classifies a code-less error from a client the caller ended as a connection error', async () => {
    const client = newClient();
    await client.connect();
    await client.end();

    expect(
      normalizePgClientError(client, new Error('Client was closed and is not queryable')),
    ).toBeInstanceOf(SqlConnectionError);
  });
});

describe('postgres driver client ownership', () => {
  it('uses a connected supplied client as-is and does not end it on close', async () => {
    const client = newClient();
    await client.connect();
    const connect = vi.spyOn(client, 'connect');
    const end = vi.spyOn(client, 'end');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );

    expect(await queryRows(driver, 'select 1 as one')).toEqual([{ one: '1' }]);
    await driver.close();

    expect(connect).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
    expect(await client.query('select 2 as two')).toMatchObject({ rows: [{ two: 2 }] });
    end.mockRestore();
    await client.end();
  });

  it('connects an unconnected supplied client and does not end it on close', async () => {
    const client = newClient();
    const end = vi.spyOn(client, 'end');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );

    expect(await queryRows(driver, 'select 1 as one')).toEqual([{ one: '1' }]);
    await driver.close();

    expect(end).not.toHaveBeenCalled();
    expect(await client.query('select 2 as two')).toMatchObject({ rows: [{ two: 2 }] });
    end.mockRestore();
    await client.end();
  });

  it('connects a client it owns and ends it on close', async () => {
    const client = newClient();
    const end = vi.spyOn(client, 'end');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: true },
      { disabled: true },
    );

    expect(await queryRows(driver, 'select 1 as one')).toEqual([{ one: '1' }]);
    await driver.close();

    expect(end).toHaveBeenCalledTimes(1);
  });

  it.each([
    [false, 0],
    [true, 1],
  ])('ends a pool on close only when it owns it (owns: %s)', async (ownedByDriver, ends) => {
    const pool = new Pool({ host: '127.0.0.1', port, database: 'postgres', user: 'postgres' });
    const end = vi.spyOn(pool, 'end');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgPool', pool, ownedByDriver },
      { disabled: true },
    );

    expect(await queryRows(driver, 'select 1 as one')).toEqual([{ one: '1' }]);
    await driver.close();

    expect(end).toHaveBeenCalledTimes(ends);
    if (!ownedByDriver) await pool.end();
  });

  it('uses an owned client that is already connected without connecting it again', async () => {
    const client = newClient();
    await client.connect();
    const connect = vi.spyOn(client, 'connect');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: true },
      { disabled: true },
    );

    expect(await queryRows(driver, 'select 1 as one')).toEqual([{ one: '1' }]);
    await driver.close();

    expect(connect).not.toHaveBeenCalled();
  });

  it('uses a supplied client that is still connecting', async () => {
    const client = newClient();
    const connecting = client.connect();
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );

    expect(await queryRows(driver, 'select 1 as one')).toEqual([{ one: '1' }]);
    await connecting;
    await driver.close();
    await client.end();
  });

  it('connects once for concurrent first uses', async () => {
    const client = newClient();
    const connect = vi.spyOn(client, 'connect');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );

    const results = await Promise.all([
      queryRows(driver, 'select 1 as one'),
      queryRows(driver, 'select 2 as two'),
    ]);

    expect(results).toEqual([[{ one: '1' }], [{ two: '2' }]]);
    expect(connect).toHaveBeenCalledTimes(1);
    await driver.close();
    await client.end();
  });

  it('reports a failed connect again on the next use instead of hanging', async () => {
    const client = new Client({ host: '127.0.0.1', port: 1, connectionTimeoutMillis: 1000 });
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );

    const [first, second] = await Promise.allSettled([
      queryRows(driver, 'select 1'),
      queryRows(driver, 'select 1'),
    ]);
    const third = await queryRows(driver, 'select 1').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(first).toMatchObject({ status: 'rejected', reason: { kind: 'sql_connection' } });
    expect(second).toMatchObject({ status: 'rejected', reason: { kind: 'sql_connection' } });
    expect(third).toBeInstanceOf(SqlConnectionError);
    expect(third).toBe(first.status === 'rejected' ? first.reason : undefined);
  });

  it('refuses a supplied client the caller already ended', async () => {
    const client = newClient();
    await client.connect();
    await client.end();

    expect(() =>
      createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
      ),
    ).toThrow(expect.objectContaining({ code: 'DRIVER.NOT_CONNECTED' }));
  });

  it('refuses a later use after the caller ends a supplied client', async () => {
    const client = newClient();
    await client.connect();
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );
    await queryRows(driver, 'select 1');

    await client.end();

    expect(driver.state).toBe('closed');
    await expect(queryRows(driver, 'select 1')).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
      why: 'The connection was lost, closed or given up by a driver.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Create a new client. If you passed it your own pg.Client, call end() on that one and pass a new one.',
        },
      ],
    });
  });

  it('rolls back its transaction on a supplied client it gives up on, and refuses to bind it again', async () => {
    const client = newClient();
    await client.connect();
    await client.query('create table item (id int)');
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );
    const connection = await driver.acquireConnection();
    const transaction = await connection.beginTransaction();
    await transaction.execute({ sql: 'insert into item values (1)' });

    await connection.destroy(new Error('rollback failed'));

    expect(await client.query('select count(*)::int as n from item')).toMatchObject({
      rows: [{ n: 0 }],
    });
    expect(() =>
      createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
      ),
    ).toThrow(expect.objectContaining({ code: 'DRIVER.NOT_CONNECTED' }));
    await client.end();
  });

  it('gives up a supplied client, and refuses to bind it again, even when its ROLLBACK throws at once', async () => {
    const client = newClient();
    await client.connect();
    const driver = createBoundDriverFromBinding(
      { kind: 'pgClient', client, ownedByDriver: false },
      { disabled: true },
    );
    const connection = await driver.acquireConnection();
    await connection.beginTransaction();
    const query = client.query.bind(client);
    let refused = 0;
    vi.spyOn(client, 'query').mockImplementation(((config: unknown) => {
      const text =
        typeof config === 'object' && config !== null && 'text' in config ? config.text : config;
      if (text === 'ROLLBACK') {
        refused++;
        throw new Error('rollback refused');
      }
      return query(config as string);
    }) as typeof client.query);

    await expect(connection.destroy(new Error('rollback failed'))).resolves.toBeUndefined();
    expect(refused).toBe(1);

    expect(() =>
      createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
      ),
    ).toThrow(expect.objectContaining({ code: 'DRIVER.NOT_CONNECTED' }));
    vi.restoreAllMocks();
    await client.query('ROLLBACK');
    await client.end();
  });

  it.each([
    ['BEGIN', { batchSize: 1 }],
    ['the cursor', { batchSize: 1 }],
    ['COMMIT', { batchSize: 1 }],
    ['BEGIN of a transaction', { disabled: true }],
    ['COMMIT of a transaction', { disabled: true }],
    ['ROLLBACK of a transaction', { disabled: true }],
  ] as const)(
    'passes on what a supplied client throws at once for %s, and gives the client up without an error',
    async (statement, cursor) => {
      const client = newClient();
      await client.connect();
      const query = client.query.bind(client);
      const failure = new Error('thrown at once');
      vi.spyOn(client, 'query').mockImplementation(((config: unknown) => {
        const refuses =
          statement === 'the cursor'
            ? typeof config === 'object' && config !== null && 'read' in config
            : config === statement.split(' ')[0];
        if (refuses) throw failure;
        return query(config as string);
      }) as typeof client.query);
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        cursor,
      );
      const connection = await driver.acquireConnection();

      const run = async () => {
        if (!statement.endsWith('of a transaction')) return queryRows(connection, 'select 1');
        const transaction = await connection.beginTransaction();
        return statement.startsWith('COMMIT') ? transaction.commit() : transaction.rollback();
      };

      await expect(run()).rejects.toBe(failure);
      await expect(connection.destroy()).resolves.toBeUndefined();
      vi.restoreAllMocks();
      expect(await client.query('select now() = statement_timestamp() as alone')).toMatchObject({
        rows: [{ alone: true }],
      });
      await client.end();
    },
  );
});
