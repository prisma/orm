import { EventEmitter } from 'node:events';
import type { Client } from 'pg';
import { types as pgTypes } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { PostgresControlDriver } from '../src/exports/control';

describe('@internal/driver-postgres control', () => {
  it('absorbs client error events after create() instead of crashing the process', async () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const mockClient = {
      connect: vi.fn(async () => {}),
      end: vi.fn(async () => {}),
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        listeners.set(event, listener);
      }),
    };
    vi.doMock('pg', () => ({
      Client: vi.fn(function Client() {
        return mockClient;
      }),
    }));
    vi.resetModules();
    const { default: descriptor } = await import('../src/exports/control');

    const driver = await descriptor.create('postgres://localhost/test');

    expect(listeners.has('error')).toBe(true);
    expect(() =>
      listeners.get('error')?.(new Error('connection terminated unexpectedly')),
    ).not.toThrow();

    await driver.close();
    vi.doUnmock('pg');
  });

  it('passes a connect timeout to the client only when asked for one, and the session settings as startup options', async () => {
    const configs: unknown[] = [];
    const mockClient = { connect: vi.fn(async () => {}), end: vi.fn(async () => {}), on: vi.fn() };
    vi.doMock('pg', () => ({
      Client: vi.fn(function Client(config: unknown) {
        configs.push(config);
        return mockClient;
      }),
    }));
    vi.resetModules();
    const { default: descriptor } = await import('../src/exports/control');

    await descriptor.create('postgres://localhost/test', {
      connectTimeoutMs: 3000,
      sessionSettings: { DateStyle: 'ISO' },
    });
    await descriptor.create('postgres://localhost/test');

    const connection = { host: 'localhost', database: 'test', user: '', password: '', port: '' };
    expect(configs).toEqual([
      { ...connection, connectionTimeoutMillis: 3000, options: '-c DateStyle=ISO' },
      connection,
    ]);
    vi.doUnmock('pg');
  });

  it('queries arrays as raw text while preserving scalar parsers', async () => {
    const query = vi.fn(
      async (config: {
        readonly text: string;
        readonly values?: readonly unknown[];
        readonly types?: {
          readonly getTypeParser: (oid: number, format?: string) => (value: string) => unknown;
        };
      }) => {
        expect(config.types?.getTypeParser(1009, 'text')('{a,b}')).toBe('{a,b}');
        expect(config.types?.getTypeParser(1114, 'text')('2026-01-02 03:04:05')).toEqual(
          pgTypes.getTypeParser(1114, 'text')('2026-01-02 03:04:05'),
        );
        return { rows: [{ name: 'appdb' }] };
      },
    );
    const driver = new PostgresControlDriver({ query, on: () => undefined } as unknown as Client);

    await expect(driver.query('select 1')).resolves.toEqual({ rows: [{ name: 'appdb' }] });
  });

  it('names the connected database', async () => {
    const mockClient = {
      on: () => undefined,
      query: vi.fn(async () => ({ rows: [{ name: 'appdb' }] })),
    };
    const driver = new PostgresControlDriver(mockClient as unknown as Client);

    await expect(driver.databaseName()).resolves.toBe('appdb');
  });

  it('names nothing when the server returns no name', async () => {
    const mockClient = {
      on: () => undefined,
      query: vi.fn(async () => ({ rows: [] })),
    };
    const driver = new PostgresControlDriver(mockClient as unknown as Client);

    await expect(driver.databaseName()).resolves.toBeUndefined();
  });

  it('close() resolves even when the underlying client.end() rejects', async () => {
    const mockClient = {
      on: () => undefined,
      end: vi.fn(async () => {
        throw new Error('connection already dropped');
      }),
    };
    const driver = new PostgresControlDriver(mockClient as unknown as Client);

    await expect(driver.close()).resolves.toBeUndefined();
  });

  it('classifies a code-less error after the client ended as a connection error', async () => {
    const client = new EventEmitter();
    const cause = new Error('Connection terminated unexpectedly');
    const driver = new PostgresControlDriver(
      Object.assign(client, {
        query: vi.fn(async () => {
          client.emit('end');
          throw cause;
        }),
      }) as unknown as Client,
    );

    await expect(driver.query('select 1')).rejects.toMatchObject({
      kind: 'sql_connection',
      cause,
    });
  });

  it('leaves a code-less error on a live client unclassified', async () => {
    const cause = new Error('Connection terminated unexpectedly');
    const driver = new PostgresControlDriver({
      on: () => undefined,
      query: vi.fn(async () => {
        throw cause;
      }),
    } as unknown as Client);

    await expect(driver.query('select 1')).rejects.toBe(cause);
  });

  it('passes on the error of a query_timeout without a code, which callers would take for an error of the driver', async () => {
    const cause = new Error('Query read timeout');
    const driver = new PostgresControlDriver({
      on: () => undefined,
      query: vi.fn(async () => {
        throw cause;
      }),
    } as unknown as Client);

    await expect(driver.query('select 1')).rejects.toBe(cause);
    expect(cause).not.toHaveProperty('code');
  });

  describe('a connection given as { url, password }', () => {
    async function configsOf(...connections: unknown[]) {
      const configs: Array<{ readonly password?: unknown }> = [];
      const mockClient = {
        connect: vi.fn(async () => {}),
        end: vi.fn(async () => {}),
        on: vi.fn(),
      };
      vi.doMock('pg', () => ({
        Client: vi.fn(function Client(config: { readonly password?: unknown }) {
          configs.push(config);
          return mockClient;
        }),
      }));
      vi.resetModules();
      const { default: descriptor } = await import('../src/exports/control');
      for (const connection of connections) {
        await descriptor.create(connection as Parameters<typeof descriptor.create>[0]);
      }
      vi.doUnmock('pg');
      return configs;
    }

    it('gives the pg client the password, a string or a function', async () => {
      const token = async () => 'token';
      const url = 'postgres://app@db.example.com/app';

      const configs = await configsOf({ url, password: token }, { url, password: 'secret' }, url);

      expect(configs.map((config) => config.password)).toEqual([token, 'secret', '']);
    });

    it.each([
      [{ url: 'postgres://app@db.example.com/app', password: 42 }, 'invalid password input'],
      [
        { url: 'postgres://app:url-secret@db.example.com/app', password: 'hunter2-secret' },
        'password in url and password option',
      ],
      [{ password: 'hunter2-secret' }, 'invalid url input'],
      [
        { url: '?host=db.example.com&password=url-secret', password: 'hunter2-secret' },
        'password in url and password option',
      ],
      [
        {
          url: 'postgres://app@db.example.com/app?password=&password=url-secret',
          password: 'hunter2-secret',
        },
        'password in url and password option',
      ],
      [
        {
          url: 'postgres://app:url-secret@/app?host=/var/run/postgresql',
          password: 'hunter2-secret',
        },
        'password in url and password option',
      ],
    ])('refuses %j without the password or the url in the error', async (connection, reason) => {
      const { default: descriptor } = await import('../src/exports/control');

      const error = await descriptor
        .create(connection as Parameters<typeof descriptor.create>[0])
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code: 'RUNTIME.BINDING_INVALID', meta: { reason } });
      const { message, why, fix, meta } = error as Record<string, unknown>;
      const text = JSON.stringify({ message, why, fix, meta });
      for (const value of ['hunter2-secret', 'url-secret', 'db.example.com']) {
        expect(text).not.toContain(value);
      }
    });
  });
});
