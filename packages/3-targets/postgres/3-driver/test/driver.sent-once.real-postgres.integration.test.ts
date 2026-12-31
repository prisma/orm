import { setTimeout as sleep } from 'node:timers/promises';
import type { PreparedStatementHandle, SqlQueryable } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { timedOut } from './sql-queryable-test-utils';

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const QUERY_TIMEOUT_MILLIS = 250;

async function connectAdmin(): Promise<pg.Client | undefined> {
  const client = new pg.Client({
    connectionString: serverUrl,
    connectionTimeoutMillis: timeouts.databaseOperation,
  });
  try {
    await client.connect();
    return client;
  } catch {
    return undefined;
  }
}

const admin = await connectAdmin();

it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
  expect(
    admin,
    'No PostgreSQL server answers at DATABASE_URL, or at localhost:5432 when it is unset, so the tests of statements sent once were skipped',
  ).toBeDefined();
});

function preparedHandle(): PreparedStatementHandle {
  let name: unknown;
  return {
    get: () => name,
    set: (value) => {
      name = value;
    },
  };
}

describe.runIf(admin !== undefined)('a statement is sent once', () => {
  let tables = 0;
  let table = '';
  const cleanups: (() => Promise<unknown>)[] = [];

  const ask = async (sql: string) => {
    if (admin === undefined) throw new Error('No PostgreSQL server');
    return (await admin.query(sql)).rows;
  };
  const stored = async () =>
    (await ask(`SELECT value FROM ${table} ORDER BY id`)).map((row) => row.value);

  afterAll(async () => {
    await admin?.end();
  }, timeouts.databaseOperation);

  // A table for each test, so that a statement one test leaves behind cannot hold up the next.
  beforeEach(async () => {
    table = `sent_once_${process.pid}_${tables++}`;
    await ask(`CREATE TABLE ${table} (id serial PRIMARY KEY, value text)`);
  }, timeouts.databaseOperation);

  afterEach(async () => {
    vi.restoreAllMocks();
    await settleAll();
    await ask(`DROP TABLE ${table} CASCADE`);
  }, timeouts.databaseOperation);

  async function settleAll(): Promise<void> {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  }

  /** Runs once, when the test calls it or else before the drivers close, which wait for held connections. */
  function atEnd(run: () => Promise<unknown>): () => Promise<unknown> {
    let running: Promise<unknown> | undefined;
    const once = () => (running ??= run());
    cleanups.unshift(once);
    return once;
  }

  function open(
    kind: 'pool' | 'client',
    cursor: { batchSize: number } | { disabled: true },
    config: pg.PoolConfig = {},
  ) {
    const connection = { connectionString: serverUrl, application_name: table, ...config };
    const driver = createBoundDriverFromBinding(
      kind === 'pool'
        ? { kind: 'pgPool', pool: new pg.Pool({ ...connection, max: 1 }), ownedByDriver: true }
        : { kind: 'pgClient', client: new pg.Client(connection), ownedByDriver: true },
      cursor,
    );
    cleanups.push(() => driver.close());
    return driver;
  }

  const insert = async (on: SqlQueryable, prepared = false) => {
    const values: unknown[] = [];
    const rows = on.query<{ value: string }>({
      sql: `INSERT INTO ${table} (value) VALUES ($1) RETURNING value`,
      params: ['written'],
      ...(prepared ? { preparedStatementHandle: preparedHandle() } : {}),
    });
    for await (const row of rows) values.push(row.value);
    return values;
  };

  /** Holds the table so that a write waits, for longer than the time limit of the statement. */
  async function holdTable(): Promise<void> {
    const holder = new pg.Client({ connectionString: serverUrl });
    await holder.connect();
    await holder.query(`BEGIN; LOCK TABLE ${table} IN EXCLUSIVE MODE`);
    const freed = sleep(3 * QUERY_TIMEOUT_MILLIS)
      .then(() => holder.query('COMMIT'))
      .then(() => holder.end());
    cleanups.push(() => freed);
  }

  /** The rows once the server has finished everything the driver sent, a statement the driver stopped waiting for included. */
  async function storedInTheEnd(): Promise<unknown[]> {
    await settleAll();
    await vi.waitFor(async () => {
      const sessions = `SELECT FROM pg_stat_activity WHERE application_name = '${table}'`;
      expect(await ask(sessions)).toEqual([]);
    }, timeouts.databaseOperation);
    return stored();
  }

  it(
    'a client the application supplied is in no transaction after the driver gave it up while its BEGIN ran',
    async () => {
      const client = new pg.Client({ connectionString: serverUrl });
      await client.connect();
      cleanups.push(() => client.end());
      const query = vi.spyOn(client, 'query');
      const driver = createBoundDriverFromBinding(
        { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
      );
      const connection = await driver.acquireConnection();
      const destroy = atEnd(() => connection.destroy());
      const starting = connection.beginTransaction().catch(() => undefined);
      const begins = () => query.mock.calls.filter(([sql]) => sql === 'BEGIN').length;
      for (let turn = 0; turn < 100 && begins() === 0; turn++) await undefined;
      expect(begins()).toBe(1);

      await destroy();
      await starting;
      await client.query(`INSERT INTO ${table} (value) VALUES ('kept')`);

      expect(await stored()).toEqual(['kept']);
    },
    timeouts.databaseOperation,
  );

  describe.each(['pool', 'client'] as const)('on a %s', (kind) => {
    describe.each([
      ['a cursor', { batchSize: 1 }, false],
      ['a cursor on a prepared statement', { batchSize: 1 }, true],
      ['no cursor', { disabled: true }, false],
    ] as const)('with %s', (_, cursor, prepared) => {
      it(
        'when query_timeout ends the wait for a write',
        async () => {
          const driver = open(kind, cursor, { query_timeout: QUERY_TIMEOUT_MILLIS });
          await holdTable();

          await expect(insert(driver, prepared)).rejects.toMatchObject(timedOut);

          expect(await storedInTheEnd()).toEqual(['written']);
        },
        timeouts.databaseOperation,
      );

      it(
        'and not stored when a statement_timeout below the query_timeout stops the write',
        async () => {
          const driver = open(kind, cursor, {
            query_timeout: 2 * QUERY_TIMEOUT_MILLIS,
            statement_timeout: QUERY_TIMEOUT_MILLIS / 5,
          });
          await holdTable();

          await expect(insert(driver, prepared)).rejects.toMatchObject({ sqlState: '57014' });

          expect(await storedInTheEnd()).toEqual([]);
        },
        timeouts.databaseOperation,
      );

      it(
        'when query_timeout ends the wait for a write in a transaction',
        async () => {
          const driver = open(kind, cursor, { query_timeout: 2 * QUERY_TIMEOUT_MILLIS });
          const connection = await driver.acquireConnection();
          const release = atEnd(() => connection.release());
          const tx = await connection.beginTransaction();
          await holdTable();

          await expect(insert(tx, prepared)).rejects.toMatchObject(timedOut);
          await tx.rollback();
          await release();

          expect(await storedInTheEnd()).toEqual([]);
        },
        timeouts.databaseOperation,
      );
    });

    it(
      'and a transaction can run again after a prepared statement in it was out of date',
      async () => {
        const driver = open(kind, { disabled: true });
        const connection = await driver.acquireConnection();
        const release = atEnd(() => connection.release());
        const handle = preparedHandle();
        const run = async (value: string) => {
          const tx = await connection.beginTransaction();
          try {
            await tx.execute({ sql: `INSERT INTO ${table} (value) VALUES ('before')` });
            await tx.execute({
              sql: `INSERT INTO ${table} (value) VALUES ($1)`,
              params: [value],
              preparedStatementHandle: handle,
            });
          } catch (error) {
            await tx.rollback();
            throw error;
          }
          await tx.commit();
        };
        await run('first');
        await connection.execute({ sql: 'DEALLOCATE ALL' });

        await expect(run('second')).rejects.toMatchObject({
          code: 'DRIVER.PREPARE_FAILED',
          cause: { sqlState: '25P02' },
        });
        expect(await stored()).toEqual(['before', 'first']);

        await run('second');
        await release();
        expect(await stored()).toEqual(['before', 'first', 'before', 'second']);
      },
      timeouts.databaseOperation,
    );

    it(
      'when query_timeout passes while the caller reads the rows of a cursor',
      async () => {
        const driver = open(kind, { batchSize: 1 }, { query_timeout: QUERY_TIMEOUT_MILLIS });
        const read: unknown[] = [];

        const reading = (async () => {
          for await (const row of driver.query<{ n: string }>({
            sql: 'SELECT n FROM generate_series(1, 3) n',
          })) {
            read.push(row.n);
            if (read.length === 1) await sleep(2 * QUERY_TIMEOUT_MILLIS);
          }
        })();

        await expect(reading).rejects.toMatchObject(timedOut);
        expect(read).toEqual(['1']);
      },
      timeouts.databaseOperation,
    );

    it(
      'when query_timeout ends the wait for a later row of a cursor',
      async () => {
        const holder = new pg.Client({ connectionString: serverUrl });
        await holder.connect();
        const free = atEnd(() => holder.end());
        await holder.query('SELECT pg_advisory_lock($1)', [process.pid]);
        const driver = open(kind, { batchSize: 1 }, { query_timeout: QUERY_TIMEOUT_MILLIS });
        const read: unknown[] = [];

        const reading = (async () => {
          for await (const row of driver.query<{ n: string }>({
            sql: `SELECT n, CASE WHEN n = 3 THEN pg_advisory_xact_lock(${process.pid})::text END FROM generate_series(1, 3) n`,
          })) {
            read.push(row.n);
            if (read.length === 2) {
              void sleep(3 * QUERY_TIMEOUT_MILLIS).then(free);
            }
          }
        })();

        await expect(reading).rejects.toMatchObject(timedOut);
        expect(read).toEqual(['1', '2']);
      },
      timeouts.databaseOperation,
    );

    it(
      'when the caller throws into the rows of a cursor',
      async () => {
        const driver = open(kind, { batchSize: 1 });
        const rows = driver
          .query({ sql: `INSERT INTO ${table} (value) VALUES ('a'), ('b') RETURNING value` })
          [Symbol.asyncIterator]();
        await rows.next();

        await expect(rows.throw?.(new Error('the caller gave up'))).rejects.toThrow(
          'the caller gave up',
        );

        expect(await storedInTheEnd()).toEqual(['a', 'b']);
      },
      timeouts.databaseOperation,
    );

    it(
      'when query_timeout ends the wait for the COMMIT of a cursor outside a transaction',
      async () => {
        await ask(
          `CREATE FUNCTION ${table}_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(${(1.5 * QUERY_TIMEOUT_MILLIS) / 1000}); RETURN NULL; END $$`,
        );
        await ask(
          `CREATE CONSTRAINT TRIGGER slow AFTER INSERT ON ${table} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${table}_slow()`,
        );
        cleanups.push(async () => {
          await ask(`DROP FUNCTION ${table}_slow() CASCADE`);
        });
        const driver = open(kind, { batchSize: 1 }, { query_timeout: QUERY_TIMEOUT_MILLIS });

        await expect(insert(driver)).rejects.toMatchObject(timedOut);

        expect(await storedInTheEnd()).toEqual(['written']);
      },
      timeouts.databaseOperation,
    );
  });

  it.each([true, false])(
    'and once more when the server refused its plan, also with parameters in the server log, with a cursor: %s',
    async (cursor) => {
      const driver = open('pool', cursor ? { batchSize: 1 } : { disabled: true }, {
        options: '-c log_parameter_max_length_on_error=-1',
      });
      const request = {
        sql: `SELECT value FROM ${table} WHERE value <> $1::text`,
        params: ['x'],
        preparedStatementHandle: preparedHandle(),
      };
      const read = async () => {
        const values: unknown[] = [];
        for await (const row of driver.query<{ value: unknown }>(request)) values.push(row.value);
        return values;
      };
      await ask(`INSERT INTO ${table} (value) VALUES ('1')`);
      expect(await read()).toEqual(['1']);
      await ask(`ALTER TABLE ${table} ALTER value TYPE varchar(9)`);

      expect(await read()).toEqual(['1']);
    },
    timeouts.databaseOperation,
  );

  describe.each([
    ['off', undefined],
    ['on', '-c log_parameter_max_length_on_error=-1'],
  ])('when something meets a stale plan, with parameters in the server log %s', (_, options) => {
    /** Commits a row, and then runs a statement whose plan went stale on this connection. */
    const commitsThenStale = () =>
      `INSERT INTO ${table} (value) VALUES ('committed'); COMMIT; EXECUTE 'EXECUTE ${table}_inner';`;

    async function withStaleInnerStatement() {
      const driver = open('pool', { disabled: true }, { options });
      await ask(`CREATE TABLE ${table}_other (value int)`);
      cleanups.push(() => ask(`DROP TABLE ${table}_other`));
      await driver.execute({ sql: `PREPARE ${table}_inner AS SELECT value FROM ${table}_other` });
      await ask(`ALTER TABLE ${table}_other ALTER value TYPE text`);
      return driver;
    }

    it.each(['CALL', 'call', '/* traced */ CALL'])(
      'inside a procedure that has committed, called with %s',
      async (call) => {
        await ask(
          `CREATE PROCEDURE ${table}_commits(x text) LANGUAGE plpgsql AS $$ BEGIN ${commitsThenStale()} END $$`,
        );
        const driver = await withStaleInnerStatement();
        cleanups.push(() => ask(`DROP PROCEDURE ${table}_commits(text)`));

        await expect(
          driver.execute({
            sql: `${call} ${table}_commits($1)`,
            params: ['x'],
            preparedStatementHandle: preparedHandle(),
          }),
        ).rejects.toMatchObject({ sqlState: '0A000' });

        expect(await storedInTheEnd()).toEqual(['committed']);
      },
      timeouts.databaseOperation,
    );

    it(
      'inside a DO block that has committed',
      async () => {
        const driver = await withStaleInnerStatement();

        await expect(
          driver.execute({
            sql: `DO $$ BEGIN ${commitsThenStale()} END $$`,
            preparedStatementHandle: preparedHandle(),
          }),
        ).rejects.toMatchObject({ sqlState: '0A000' });

        expect(await storedInTheEnd()).toEqual(['committed']);
      },
      timeouts.databaseOperation,
    );

    it(
      'that is the plan of the CALL itself, a later call works again',
      async () => {
        const create = (type: string) =>
          ask(
            `CREATE PROCEDURE ${table}_echo(INOUT x ${type}) LANGUAGE plpgsql AS $$ BEGIN INSERT INTO ${table} (value) VALUES (x); COMMIT; END $$`,
          );
        await create('text');
        cleanups.push(() => ask(`DROP PROCEDURE ${table}_echo`));
        const driver = open('pool', { disabled: true }, { options });
        const call = async (value: string) => {
          const rows: unknown[] = [];
          for await (const row of driver.query({
            sql: `CALL ${table}_echo($1::text)`,
            params: [value],
            preparedStatementHandle: handle,
          })) {
            rows.push(row);
          }
          return rows;
        };
        const handle = preparedHandle();
        expect(await call('a')).toEqual([{ x: 'a' }]);
        await ask(`DROP PROCEDURE ${table}_echo`);
        await create('varchar');

        const second = call('b');
        if (options === undefined) await second;
        else await expect(second).rejects.toMatchObject({ sqlState: '0A000' });

        expect(await call('c')).toEqual([{ x: 'c' }]);
        expect(await stored()).toEqual(options === undefined ? ['a', 'b', 'c'] : ['a', 'c']);
      },
      timeouts.databaseOperation,
    );
  });

  it.each([
    ['a promise of the cursor', async (cursor: unknown) => cursor],
    ['nothing', () => undefined],
    ['a list with the cursor', async (cursor: unknown) => [cursor, undefined]],
  ])(
    'when something wraps query() and returns %s',
    async (what, change) => {
      const query = pg.Client.prototype.query;
      let inserts = 0;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        first: unknown,
        ...rest: unknown[]
      ) {
        const text =
          typeof first === 'object' && first !== null && 'text' in first ? first.text : first;
        if (String(text).startsWith('INSERT')) inserts++;
        const answer = Reflect.apply(query, this, [first, ...rest]);
        return typeof first === 'object' && first !== null && 'read' in first
          ? change(answer)
          : answer;
      } as typeof query);
      const driver = open('pool', { batchSize: 1 });

      if (what !== 'a promise of the cursor') {
        const error: unknown = await insert(driver).catch((refused: unknown) => refused);
        expect(error).toMatchObject({
          code: 'DRIVER.CURSOR_NOT_RETURNED',
          message:
            'The pg client was given a cursor, and its query() returned neither the cursor nor a result. The statement may have run.',
          why: 'Something that wraps the query() method of the pg client, such as a tracing library, does not return what pg returned. Nothing of a transaction is stored before its COMMIT is sent. If the statement was the COMMIT, or ran outside a transaction, what it writes or commits may be stored or not, and neither this error nor Prisma can tell which. In these two cases, if you send the statement or run the transaction again, its work may be stored twice.',
          nextActions: [
            {
              kind: 'edit-file',
              label:
                "Let the wrapper return what pg's query() returned. If it is in a package that you installed, update the package or switch off what it does with pg. Or create the Prisma client without the cursor option.",
            },
          ],
        });
        expect(error).not.toHaveProperty('fix');
        expect(inserts).toBe(1);
        await insert(driver).catch(() => undefined);
        expect(inserts).toBe(2);
        expect(await storedInTheEnd()).toEqual([]);
      } else {
        expect(await insert(driver)).toEqual(['written']);
        await expect(
          (async () => {
            for await (const _row of driver.query({ sql: 'SELECT 1 / 0' })) {
              // the statement fails
            }
          })(),
        ).rejects.toMatchObject({ sqlState: '22012' });
        expect(await storedInTheEnd()).toEqual(['written']);
      }
    },
    timeouts.databaseOperation,
  );

  it(
    'when a library hands pg a plain copy of the cursor, and the transaction ends without waiting for the reader',
    async () => {
      const query = pg.Client.prototype.query;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        first: unknown,
        ...rest: unknown[]
      ) {
        const isCursor = typeof first === 'object' && first !== null && 'read' in first;
        return Reflect.apply(query, this, [isCursor ? { ...first } : first, ...rest]);
      } as typeof query);
      const driver = open('pool', { batchSize: 1 });
      const connection = await driver.acquireConnection();
      const release = atEnd(() => connection.release());
      const transaction = await connection.beginTransaction();
      const rows = transaction
        .query<{ value: string }>({
          sql: `INSERT INTO ${table} (value) VALUES ('a'), ('b') RETURNING value`,
        })
        [Symbol.asyncIterator]();
      await rows.next();

      await transaction.commit();

      expect([await rows.next(), await rows.next()]).toEqual([
        { done: false, value: { value: 'b' } },
        { done: true, value: undefined },
      ]);
      await release();
      expect(await stored()).toEqual(['a', 'b']);
    },
    timeouts.databaseOperation,
  );

  it(
    'also when the server refuses the ROLLBACK after it, which closes the connection',
    async () => {
      const driver = open('pool', { disabled: true });
      const session = async (on: SqlQueryable) => {
        for await (const { pid } of on.query<{ pid: string }>({
          sql: 'SELECT pg_backend_pid() AS pid',
        })) {
          return pid;
        }
        return undefined;
      };
      const connection = await driver.acquireConnection();
      const release = atEnd(() => connection.release());
      const before = await session(connection);
      const transaction = await connection.beginTransaction();
      await insert(transaction);
      const query = pg.Client.prototype.query;
      const refusing = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        return args[0] === 'ROLLBACK'
          ? Promise.reject(
              Object.assign(new Error('canceling statement due to user request'), {
                code: '57014',
                severity: 'ERROR',
              }),
            )
          : Reflect.apply(query, this, args);
      } as typeof query);

      await expect(transaction.rollback()).rejects.toMatchObject({ sqlState: '57014' });
      refusing.mockRestore();
      await release();

      expect(await session(driver)).not.toBe(before);
      expect(await insert(driver)).toEqual(['written']);
      expect(await storedInTheEnd()).toEqual(['written']);
    },
    timeouts.databaseOperation,
  );

  it.each([
    ['0A000', 'execute'],
    ['26000', 'execute'],
    ['0A000', 'queryAll'],
    ['26000', 'queryAll'],
  ] as const)(
    'when a prepared CALL commits its work and then fails with %s inside the procedure, sent with %s()',
    async (code, method) => {
      await ask(
        `CREATE PROCEDURE ${table}_commits() LANGUAGE plpgsql AS $$ BEGIN INSERT INTO ${table} (value) VALUES ('committed'); COMMIT; RAISE EXCEPTION 'refused' USING ERRCODE = '${code}'; END $$`,
      );
      cleanups.push(() => ask(`DROP PROCEDURE ${table}_commits()`));
      const driver = open('pool', { disabled: true });

      await expect(
        driver[method]?.({
          sql: `CALL ${table}_commits()`,
          preparedStatementHandle: preparedHandle(),
        }),
      ).rejects.toMatchObject({ message: 'refused', sqlState: code });

      expect(await storedInTheEnd()).toEqual(['committed']);
    },
    timeouts.databaseOperation,
  );

  it(
    'when a plain copy of the cursor holds several statements, and names that error',
    async () => {
      const query = pg.Client.prototype.query;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        first: unknown,
        ...rest: unknown[]
      ) {
        const copied =
          typeof first === 'object' && first !== null && 'read' in first ? { ...first } : first;
        return Reflect.apply(query, this, [copied, ...rest]);
      } as typeof query);
      const one = `INSERT INTO ${table} (value) VALUES ('written') RETURNING value`;

      await expect(
        (async () => {
          for await (const _row of open('pool', { batchSize: 1 }).query({
            sql: `${one}; ${one}`,
          })) {
            // the query fails before it gives a row
          }
        })(),
      ).rejects.toMatchObject({ code: 'DRIVER.MULTIPLE_STATEMENTS', details: { results: 2 } });

      expect(await storedInTheEnd()).toEqual(['written', 'written']);
    },
    timeouts.databaseOperation,
  );

  it.each([false, true])(
    'when a tracing library replaces the cursor with a plain copy of it, on a prepared statement: %s',
    async (prepared) => {
      const query = pg.Client.prototype.query;
      vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        config: unknown,
        ...rest: unknown[]
      ) {
        const copied =
          typeof config === 'object' && config !== null && 'text' in config
            ? { ...config, text: `${config.text} /*traced*/` }
            : config;
        return Reflect.apply(query, this, [copied, ...rest]);
      } as typeof query);
      const driver = open('pool', { batchSize: 1 });

      const written = await insert(driver, prepared);

      expect(written).toEqual(['written']);
      expect(await storedInTheEnd()).toEqual(['written']);
    },
    timeouts.databaseOperation,
  );
});
