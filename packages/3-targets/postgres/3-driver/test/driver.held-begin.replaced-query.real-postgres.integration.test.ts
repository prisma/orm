import { setTimeout as sleep } from 'node:timers/promises';
import { timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { type Driver, describeOnPostgres, HOLD, serverUrl } from './held-begin-harness';

describeOnPostgres('a held BEGIN when query() of pg was replaced', (t) => {
  const { open, insert, stored, noOpenTransaction, inTransaction } = t;

  describe('when the query() of a client is replaced, as in a test', () => {
    const answers = async () => ({ command: 'INSERT', rowCount: 1, fields: [], rows: [] });

    it.each([
      ['has never connected', () => new pg.Client()],
      [
        'has connected',
        async () => {
          const client = new pg.Client({ connectionString: serverUrl });
          await client.connect();
          t.cleanups.push(() => client.end());
          return client;
        },
      ],
    ])(
      'and it answers with a promise and calls no callback, on a client that %s, the BEGIN goes separately',
      async (_, makeClient) => {
        const client = await makeClient();
        const query = vi.spyOn(client, 'query').mockImplementation(answers);
        const pool = Object.assign(new pg.Pool(), {
          connect: async () => Object.assign(client, { release() {} }),
        });
        const driver = createBoundDriverFromBinding(
          { kind: 'pgPool', pool, ownedByDriver: false },
          { disabled: true },
          { allowBeginWithFirstStatement: true },
        );

        for (let round = 0; round < 2; round++) {
          await inTransaction(driver, (tx) => tx.execute(insert('a')));
        }

        const sent = query.mock.calls.map(([statement]) =>
          typeof statement === 'string' ? statement : Reflect.get(statement, 'text'),
        );
        const { sql } = insert('a');
        expect(sent.filter(Boolean)).toEqual(['BEGIN', sql, 'COMMIT', 'BEGIN', sql, 'COMMIT']);
      },
      timeouts.databaseOperation,
    );
  });

  it(
    "goes separately when each client of a pool gets a query() of its own in the pool's connect event",
    async () => {
      const pool = new pg.Pool({
        connectionString: t.proxy.url,
        application_name: t.table,
        max: 1,
      });
      pool.on('connect', (client) => {
        client.query = client.query.bind(client);
      });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: true },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      t.cleanups.push(() => driver.close());
      await inTransaction(driver, (tx) => tx.execute(insert('a')));

      expect(t.proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
    },
    timeouts.databaseOperation,
  );

  describe("when the application put its own query() in the place of pg's", () => {
    type Query = (...args: unknown[]) => unknown;

    const wrappers: Record<string, (client: pg.Client, seen: unknown[]) => pg.Client> = {
      'a function on the client that copies the statement': (client, seen) => {
        const query = client.query.bind(client) as Query;
        return Object.assign(client, {
          query: (config: unknown, ...rest: unknown[]) => {
            seen.push(config);
            return typeof config === 'object'
              ? query({ ...config, query_timeout: 5000 }, ...rest)
              : query(config, ...rest);
          },
        });
      },
      'a function on the client that passes on one argument': (client, seen) => {
        const query = client.query.bind(client) as Query;
        return Object.assign(client, {
          query: (config: unknown) => {
            seen.push(config);
            return query(config);
          },
        });
      },
      'a Proxy around the client': (client, seen) =>
        new Proxy(client, {
          get(target, key) {
            const value = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            return key === 'query'
              ? (config: unknown) => {
                  seen.push(config);
                  return Reflect.apply(value, target, [config]);
                }
              : value.bind(target);
          },
        }),
    };

    const isOurQueryObject = (value: unknown) =>
      typeof value === 'object' && value !== null && 'submit' in value;

    async function expectTwoTransactions(client: pg.Client, seen: unknown[]): Promise<void> {
      const pool = Object.assign(new pg.Pool(), {
        connect: async () => Object.assign(client, { release() {} }),
      });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgPool', pool, ownedByDriver: false },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      t.proxy.reset();
      for (const value of ['a', 'b']) {
        await inTransaction(driver, (tx) => tx.execute(insert(value)));
      }
      expect(t.proxy.sent().filter((words) => words !== 'SELECT')).toEqual([
        'BEGIN',
        'INSERT',
        'COMMIT',
        'BEGIN',
        'INSERT',
        'COMMIT',
      ]);
      expect(await stored()).toEqual(['a', 'b']);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.filter(isOurQueryObject)).toEqual([]);
    }

    it.each(Object.entries(wrappers))(
      'as %s, the BEGIN goes separately and the wrapper gets no query object of ours',
      async (_, wrapClient) => {
        const client = new pg.Client({ connectionString: t.proxy.url, application_name: t.table });
        await client.connect();
        t.cleanups.push(() => client.end());
        const seen: unknown[] = [];
        await expectTwoTransactions(wrapClient(client, seen), seen);
      },
      timeouts.databaseOperation,
    );

    it(
      'as a subclass, the BEGIN goes separately and the subclass gets no query object of ours',
      async () => {
        const seen: unknown[] = [];
        class OwnClient extends pg.Client {
          override query = ((config: unknown) => {
            seen.push(config);
            return Reflect.apply(pg.Client.prototype.query, this, [config]);
          }) as pg.Client['query'];
        }
        const client = new OwnClient({ connectionString: t.proxy.url, application_name: t.table });
        await client.connect();
        t.cleanups.push(() => client.end());
        await expectTwoTransactions(client, seen);
      },
      timeouts.databaseOperation,
    );
  });

  it(
    "goes separately when a subclass has a query() that begins like pg's own and then copies the statement",
    async () => {
      class CopyingClient extends pg.Client {
        override query(config: unknown, ...rest: unknown[]): never {
          if (config === null || config === undefined) {
            throw new TypeError('Client was passed a null or undefined query');
          }
          const statement = typeof config === 'object' ? { ...config } : config;
          return Reflect.apply(pg.Client.prototype.query, this, [statement, ...rest]) as never;
        }
      }
      const client = new CopyingClient({
        connectionString: t.proxy.url,
        application_name: t.table,
      });
      await client.connect();
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: true },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      t.cleanups.push(() => driver.close());
      t.proxy.reset();

      await expect(
        inTransaction(driver, async (tx) => {
          await tx.execute(insert('a'));
          await tx.execute(insert('refused'));
        }),
      ).rejects.toMatchObject({ sqlState: '23514' });

      expect(await stored()).toEqual([]);
      expect(t.proxy.sent()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'ROLLBACK']);
    },
    timeouts.databaseOperation,
  );

  it(
    'goes separately on a client that sends its statements in a pipeline, where pg refuses query objects',
    async () => {
      const client = new pg.Client({
        connectionString: t.proxy.url,
        application_name: t.table,
        pipeline: true,
      } as pg.ClientConfig);
      // A pg without the option ignores it and doesn't set the property.
      Object.assign(client, { pipeline: true });
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: true },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      t.cleanups.push(() => driver.close());

      for (const value of ['a', 'b']) {
        t.proxy.reset();
        await inTransaction(driver, (tx) => tx.execute(insert(value)));
        expect(t.proxy.sent().filter((words) => words !== 'SELECT')).toEqual([
          'BEGIN',
          'INSERT',
          'COMMIT',
        ]);
      }
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  describe("without pg's query class", () => {
    const queryClass = Reflect.get(pg.Client, 'Query');
    afterEach(() => {
      Reflect.set(pg.Client, 'Query', queryClass);
    });

    it(
      'the BEGIN goes separately',
      async () => {
        const driver = open('pool');
        Reflect.deleteProperty(pg.Client, 'Query');
        await inTransaction(driver, (tx) => tx.execute(insert('a')));

        expect(t.proxy.sent()).toEqual(['BEGIN', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['a']);
      },
      timeouts.databaseOperation,
    );
  });

  describe("when somebody patched query() on pg's class, the BEGIN goes separately and every write is stored whole", () => {
    const query = pg.Client.prototype.query;
    type Query = (...args: unknown[]) => unknown;
    type Patch = (query: Query) => Query;
    interface Config {
      text: string;
      name?: string;
      values?: unknown[];
    }
    const isConfig = (value: unknown): value is Config =>
      typeof value === 'object' && value !== null && 'text' in value;
    const isQueryObject = (value: unknown) =>
      typeof value === 'object' && value !== null && 'submit' in value;

    const changesConfig =
      (change: (config: Config) => unknown): Patch =>
      (query) =>
      (first, ...rest) =>
        query(isConfig(first) ? change(first) : first, ...rest);
    const rebuilds = ({ text, values }: Config) => ({ text, values: values?.map((each) => each) });

    const patches: Record<string, Patch> = {
      'passes everything on':
        (query) =>
        (...args) =>
          query(...args),
      'rebuilds only queries with parameters': changesConfig((config) =>
        (config.values?.length ?? 0) > 0 ? rebuilds(config) : config,
      ),
      'rebuilds only an INSERT': changesConfig((config) =>
        config.text.startsWith('INSERT') ? rebuilds(config) : config,
      ),
      'copies the text and the values': changesConfig(rebuilds),
      'copies every object': changesConfig((config) => ({ ...config })),
      'copies objects without a name and adds a comment, as OpenTelemetry does': changesConfig(
        (config) =>
          config.name === undefined ? { ...config, text: `${config.text} /*traced*/` } : config,
      ),
      'redefines the text, as Datadog does': changesConfig((config) => {
        const text = `${config.text} /*traced*/`;
        return Object.defineProperty(config, 'text', { configurable: true, get: () => text });
      }),
      'freezes the object': changesConfig((config) => Object.freeze(config)),
      'passes on a Proxy of the object': changesConfig((config) => new Proxy(config, {})),
      'counts the values without a check': changesConfig((config) => {
        void (config as { values: unknown[] }).values.length;
        return config;
      }),
      'chains .then() on the answer':
        (query) =>
        (...args) =>
          (query(...args) as Promise<unknown>).then((result) => result),
      'awaits the answer and reads its rows':
        (query) =>
        async (...args) => {
          const result = (await query(...args)) as pg.QueryResult;
          return { ...result, rows: result.rows.slice() };
        },
      'answers with a promise of its own callback':
        (query) =>
        (first, ...rest) =>
          new Promise((resolve, reject) => {
            const values = rest.filter((arg) => typeof arg !== 'function');
            query(first, ...values, (error: unknown, result: unknown) =>
              error ? reject(error) : resolve(result),
            );
          }),
      'passes on one argument': (query) => (config) => query(config),
      'throws on a query object':
        (query) =>
        (first, ...rest) => {
          if (isQueryObject(first)) throw new TypeError('what is this?');
          return query(first, ...rest);
        },
      'rejects once a query object has its answer':
        (query) =>
        async (first, ...rest) => {
          const result = await query(first, ...rest);
          if (isQueryObject(first)) throw new TypeError('what is this?');
          return result;
        },
    };

    function patchClass(patch: Patch): void {
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        return patch((...passed) => Reflect.apply(query, this, passed))(...args);
      } as typeof query);
    }

    async function expectWholeWrite(driver: Driver): Promise<void> {
      t.proxy.reset();
      await inTransaction(driver, async (tx) => {
        await tx.execute(insert('order'));
        await tx.execute(insert('item'));
      });
      expect(t.proxy.sent()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'COMMIT']);
      await expect(
        inTransaction(driver, async (tx) => {
          await tx.execute(insert('order without an item'));
          await tx.execute(insert('refused'));
        }),
      ).rejects.toMatchObject({ sqlState: '23514' });
    }

    it.each(
      Object.entries(patches).flatMap(
        ([name, patch]) =>
          [
            ['pool', name, patch],
            ['client', name, patch],
          ] as const,
      ),
    )(
      'on a %s, with a patch that %s, from the start and when it comes later',
      async (kind, _, patch) => {
        patchClass(patch);
        await expectWholeWrite(open(kind));
        vi.restoreAllMocks();

        const driver = open(kind);
        await inTransaction(driver, (tx) => tx.execute(insert('unpatched')));
        expect(t.proxy.sent().slice(-2)).toEqual(['BEGIN+INSERT', 'COMMIT']);
        patchClass(patch);
        await expectWholeWrite(driver);

        expect(await stored()).toEqual(['order', 'item', 'unpatched', 'order', 'item']);
      },
      timeouts.databaseOperation,
    );

    it(
      'also with a patch that comes between beginTransaction() and the first statement',
      async () => {
        const driver = open('pool');
        await inTransaction(driver, async (tx) => {
          patchClass(patches['rebuilds only queries with parameters'] as Patch);
          await tx.execute(insert('order'));
          await tx.execute(insert('item'));
        });

        expect(t.proxy.sent()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'COMMIT']);
        expect(await stored()).toEqual(['order', 'item']);
      },
      timeouts.databaseOperation,
    );
  });

  describe("when a patch of pg's class rejects the BEGIN and still passes it on later", () => {
    const query = pg.Client.prototype.query;

    function rejectAndPassOnLater(): Promise<unknown>[] {
      const late: Promise<unknown>[] = [];
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        if (args[0] !== 'BEGIN') return Reflect.apply(query, this, args);
        const passOn = () => Reflect.apply(query, this, args) as Promise<unknown>;
        late.push(
          sleep(50)
            .then(passOn)
            .catch(() => undefined),
        );
        return Promise.reject(new Error('gave up'));
      } as typeof query);
      return late;
    }

    it.each([
      ['pool', HOLD],
      ['pool', {}],
      ['client', HOLD],
      ['client', {}],
    ] as const)(
      'the connection is closed and no later write is lost, on a %s, with %o',
      async (kind, start) => {
        const late = rejectAndPassOnLater();
        const driver = open(kind);

        await expect(inTransaction(driver, (tx) => tx.execute(insert('a')), start)).rejects.toThrow(
          'gave up',
        );
        await Promise.all(late);

        const later = driver.execute(insert('later'));
        if (kind === 'pool') await later;
        else await expect(later).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        expect(await stored()).toEqual(kind === 'pool' ? ['later'] : []);
        await noOpenTransaction();
      },
      timeouts.databaseOperation,
    );
  });
});
