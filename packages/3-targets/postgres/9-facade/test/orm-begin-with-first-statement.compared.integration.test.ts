import { setTimeout as sleep } from 'node:timers/promises';
import postgresDriver from '@internal/driver-postgres/runtime';
import { orm } from '@internal/sql-orm-client';
import { ifDefined } from '@internal/utils/defined';
import {
  type Interference,
  type RecordingProxy,
  startRecordingProxy,
  timeouts,
} from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import postgres from '../src/exports/runtime';
import {
  type Client,
  contract,
  createOrder,
  createTables,
  type Options,
  recorder,
  TOO_MUCH,
  truncateTables,
} from './support/held-begin-orders';

const APPLICATION = 'held-begin-compared';
/** A database of its own, because another test file has tables of the same names. */
const DATABASE = `held_begin_compared_${process.pid}`;

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const databaseUrl = Object.assign(new URL(serverUrl), { pathname: `/${DATABASE}` }).href;

async function connect(connectionString: string): Promise<pg.Client | undefined> {
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: timeouts.databaseOperation,
  });
  try {
    await client.connect();
    return client;
  } catch {
    return undefined;
  }
}

const server = await connect(serverUrl);

it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
  expect(server, 'No PostgreSQL server answers, so its tests were skipped').toBeDefined();
});

type Connected = 'a pool' | 'a pool, with cursors' | 'one client';

interface Case {
  readonly interference?: Interference;
  readonly queryTimeout?: number;
  readonly refusesFirstStatement?: true;
  readonly run?: (db: Client) => PromiseLike<unknown>;
  /** The events middleware sees when the `BEGIN` is held back. Set only if they differ from those with a separate `BEGIN`. */
  readonly heldEvents?: readonly string[];
  /** The error when the `BEGIN` and the first statement go in one message. Set only if it differs from the error with a separate `BEGIN`. With cursors, the `BEGIN` always goes separately. */
  readonly joinedError?: readonly string[];
}

const failedStart = {
  heldEvents: [
    'orm-call started',
    'transaction started',
    'statement started',
    'statement ended failed',
    'transaction ended failed',
    'statement finalized rolled-back',
    'transaction finalized rolled-back',
    'orm-call ended failed',
    'orm-call finalized unknown',
  ],
};
const lostInFirstStatement = { joinedError: ['SqlConnectionError', 'Error'] };

const before = 'cut before the server gets it';
const after = 'cut before the client gets the answer';

const cases: Record<string, Case> = {
  'all is well': {},
  'the first statement is refused': { run: (db) => createOrder(db, 2, { freight: TOO_MUCH }) },
  'the last statement is refused': { run: (db) => createOrder(db, 2, { cents: TOO_MUCH }) },
  'the first statement reads': {
    run: (db) =>
      db.orm.public.Order.where((order) => order.freight.eq(1)).updateFirst({
        freight: 7,
        items: (items) => items.create([{ id: 11, cents: 1 }]),
      }),
  },
  'the first statement reads and the last one is refused': {
    run: (db) =>
      db.orm.public.Order.where((order) => order.freight.eq(1)).updateFirst({
        freight: 7,
        items: (items) => items.create([{ id: 11, cents: TOO_MUCH }]),
      }),
  },
  'the write runs in db.transaction()': {
    run: (db) => db.transaction((tx) => createOrder(tx, 2)),
  },
  'a second write starts on the same held connection before the first message is answered': {
    interference: { text: 'BEGIN', does: 'hold back', millis: 150 },
    async run(db) {
      const connection = await db.runtime().connection();
      const held = { orm: orm({ context: db.context, runtime: connection }) };
      try {
        const first = createOrder(held, 2);
        await sleep(50);
        const [second] = await Promise.allSettled([createOrder(held, 4)]);
        await first;
        if (second.status === 'rejected') throw second.reason;
      } finally {
        await connection.release();
      }
    },
    heldEvents: [
      'orm-call started',
      'transaction started',
      'statement started',
      'orm-call started',
      'orm-call ended failed',
      'statement ended succeeded',
      'statement started',
      'statement ended succeeded',
      'transaction ended succeeded',
      'statement finalized committed',
      'orm-call finalized committed',
      'statement finalized committed',
      'transaction finalized committed',
      'orm-call ended succeeded',
      'orm-call finalized committed',
    ],
  },
  'a middleware refuses the first statement': { refusesFirstStatement: true },
  'query_timeout ends the wait for the first statement': {
    interference: { text: 'held_begin_order', does: 'hold back', millis: 1200 },
    queryTimeout: 1000,
  },
  'query_timeout ends the wait for a slow first statement, and for the ROLLBACK after it': {
    interference: { text: 'held_begin_order', does: 'hold back', millis: 900 },
    queryTimeout: 300,
    joinedError: ['DRIVER.QUERY_TIMEOUT'],
  },
  'query_timeout ends the wait for BEGIN, and for the ROLLBACK after it': {
    interference: { text: 'BEGIN', does: 'hold back', millis: 900 },
    queryTimeout: 300,
    ...failedStart,
  },
  'the connection is lost before the server gets BEGIN': {
    interference: { text: 'BEGIN', does: before },
    ...failedStart,
  },
  'the connection is lost before the client gets the answer to BEGIN': {
    interference: { text: 'BEGIN', does: after },
    ...failedStart,
  },
  'the connection is lost before the server gets the first statement': {
    interference: { text: 'held_begin_order', does: before },
    ...lostInFirstStatement,
  },
  'the connection is lost before the client gets the answer to the first statement': {
    interference: { text: 'held_begin_order', does: after },
    ...lostInFirstStatement,
  },
  'the connection is lost before the server gets the last statement': {
    interference: { text: 'held_begin_item', does: before },
  },
  'the connection is lost before the client gets the answer to the last statement': {
    interference: { text: 'held_begin_item', does: after },
  },
  'the connection is lost before the server gets COMMIT': {
    interference: { text: 'COMMIT', does: before },
  },
  'the connection is lost before the client gets the answer to COMMIT': {
    interference: { text: 'COMMIT', does: after },
  },
};

/** The code or name of an error and of its causes. */
function chainOf(error: unknown): string[] {
  const chain: string[] = [];
  for (let each: unknown = error; each instanceof Error; each = each.cause) {
    const code = Reflect.get(each, 'sqlState') ?? Reflect.get(each, 'code') ?? each.name;
    if (chain.at(-1) !== code) chain.push(code);
  }
  return chain;
}

describe.runIf(server !== undefined)(
  'an ORM write whose BEGIN goes with the first statement does what one with a separate BEGIN does',
  () => {
    let proxy: RecordingProxy;
    let admin: pg.Client | undefined;
    const cleanups: (() => Promise<unknown>)[] = [];

    const ask = async (sql: string) => {
      if (admin === undefined) throw new Error('No database');
      return (await admin.query(sql)).rows;
    };
    const stored = async () => ({
      orders: await ask('SELECT * FROM held_begin_order ORDER BY id'),
      items: await ask('SELECT * FROM held_begin_item ORDER BY id'),
    });

    beforeAll(async () => {
      await server?.query(`CREATE DATABASE ${DATABASE}`);
      admin = await connect(databaseUrl);
      await ask(createTables);
      proxy = await startRecordingProxy(databaseUrl);
    }, timeouts.databaseOperation);

    afterEach(async () => {
      vi.restoreAllMocks();
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
      await ask(truncateTables);
    }, timeouts.databaseOperation);

    afterAll(async () => {
      await proxy.close();
      await admin?.end();
      await server?.query(`DROP DATABASE ${DATABASE} WITH (FORCE)`);
      await server?.end();
    }, timeouts.databaseOperation);

    function open(connected: Connected, options: Pick<Options, 'middleware'>, config: object) {
      const connection = {
        connectionString: proxy.url,
        application_name: APPLICATION,
        ...config,
      };
      const client: pg.Client | pg.Pool =
        connected === 'one client'
          ? new pg.Client(connection)
          : new pg.Pool({ ...connection, max: 1 });
      if (client instanceof pg.Pool) client.on('error', () => undefined);
      else client.on('error', () => undefined);
      const db: Client = postgres({
        contract,
        pg: client,
        verifyContractSignature: false,
        ...options,
        ...(connected === 'a pool, with cursors' ? { cursor: {} } : {}),
      });
      cleanups.push(async () => {
        await db.close();
        await client.end();
      });
      return db;
    }

    async function outcomeOf(connected: Connected, each: Case, joins: boolean) {
      const create = postgresDriver.create.bind(postgresDriver);
      const created = vi
        .spyOn(postgresDriver, 'create')
        .mockImplementation((options) =>
          create({ ...options, allowBeginWithFirstStatement: joins }),
        );
      const events: string[] = [];
      let refuses = false;
      const db = open(
        connected,
        {
          middleware: [
            recorder(events),
            {
              name: 'refuser',
              familyId: 'sql',
              async activityStarted({ kind }) {
                if (refuses && kind === 'statement') throw new Error('refused');
              },
            },
          ],
        },
        { ...ifDefined('query_timeout', each.queryTimeout) },
      );
      await createOrder(db, 1);
      expect(created).toHaveBeenCalledOnce();
      created.mockRestore();

      events.length = 0;
      refuses = each.refusesFirstStatement === true;
      proxy.reset();
      if (each.interference !== undefined) proxy.interfere(each.interference);
      let error: string[] = [];
      try {
        await (each.run ?? ((client: Client) => createOrder(client, 2)))(db);
      } catch (caught) {
        error = chainOf(caught);
      }
      refuses = false;
      const seen = [...events];
      const sent = proxy.sent().filter((words) => words !== 'SELECT');
      proxy.reset();
      await vi.waitFor(async () =>
        expect(
          await ask(
            `SELECT state FROM pg_stat_activity WHERE application_name = '${APPLICATION}' AND state <> 'idle'`,
          ),
        ).toEqual([]),
      );
      const rows = await stored();
      const next = await createOrder(db, 3).then(() => 'works', chainOf);
      for (const cleanup of cleanups.splice(0)) await cleanup();
      await ask(truncateTables);
      return { sent, outcome: { error, events: seen, rows, next } };
    }

    describe.each(['a pool', 'a pool, with cursors', 'one client'] as const)(
      'on %s',
      (connected) => {
        it.each(Object.entries(cases))(
          'when %s',
          async (name, each) => {
            const separate = await outcomeOf(connected, each, false);
            const joined = await outcomeOf(connected, each, true);

            const canJoin = connected !== 'a pool, with cursors';
            expect(joined.outcome).toEqual({
              ...separate.outcome,
              ...ifDefined('events', each.heldEvents),
              ...ifDefined('error', canJoin ? each.joinedError : undefined),
            });
            const sendsJoined =
              canJoin &&
              name !== 'the write runs in db.transaction()' &&
              each.refusesFirstStatement === undefined;
            expect(joined.sent.some((message) => message.startsWith('BEGIN+'))).toBe(sendsJoined);
            expect(separate.sent.some((message) => message.startsWith('BEGIN+'))).toBe(false);
          },
          timeouts.databaseOperation,
        );
      },
    );
  },
);
