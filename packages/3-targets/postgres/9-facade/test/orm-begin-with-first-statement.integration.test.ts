import {
  createDevDatabase,
  type Interference,
  type RecordingProxy,
  startRecordingProxy,
  timeouts,
} from '@repo/test-utils';
import { inCi } from '@repo/test-utils/ci';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '../src/exports/contract-builder';
import postgres from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';

const serverUrl =
  process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres';

const ItemBase = model('Item', {
  fields: {
    id: field.column({ codecId: 'pg/int4@1' }).id(),
    orderId: field.column({ codecId: 'pg/int4@1' }),
    cents: field.column({ codecId: 'pg/int4@1' }),
  },
});
const OrderBase = model('Order', {
  fields: {
    id: field.column({ codecId: 'pg/int4@1' }).id(),
    freight: field.column({ codecId: 'pg/int4@1' }),
  },
});
const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Item: ItemBase.relations({
      order: rel.belongsTo(OrderBase, { from: 'orderId', to: 'id' }),
    }).sql({ table: 'held_begin_item' }),
    Order: OrderBase.relations({ items: rel.hasMany(ItemBase, { by: 'orderId' }) }).sql({
      table: 'held_begin_order',
    }),
  },
});

type Options = Parameters<typeof postgres<typeof contract>>[0];
type Middleware = NonNullable<Options['middleware']>[number];

const TABLES = 'held_begin_item, held_begin_order';
const TOO_MUCH = 5000;

async function reachable(url: string): Promise<boolean> {
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: timeouts.databaseOperation,
  });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}

const hasServer = await reachable(serverUrl);

it.runIf(inCi)('has a PostgreSQL server to run against when it runs in CI', () => {
  expect(hasServer, 'No PostgreSQL server answers, so its tests were skipped').toBe(true);
});

/** Records the transactions, statements and calls a middleware sees, with their outcomes. */
function recorder(events: string[]): Middleware {
  return {
    name: 'recorder',
    familyId: 'sql',
    async activityStarted({ kind }) {
      events.push(`${kind} started`);
    },
    async activityEnded({ kind }, { outcome }) {
      events.push(`${kind} ended ${outcome}`);
    },
    async activityFinalized({ kind }, { outcome }) {
      events.push(`${kind} finalized ${outcome}`);
    },
  };
}

describe.each([
  { server: 'PostgreSQL', runs: hasServer },
  { server: 'the dev database', runs: true },
])('an ORM write of several statements on $server', ({ server, runs }) => {
  let proxy: RecordingProxy;
  let admin: () => Promise<pg.Client>;
  const cleanups: (() => Promise<unknown>)[] = [];
  let closeServer = async () => {};

  /** The dev database takes one connection at a time, so each question opens its own. */
  async function ask(sql: string): Promise<Record<string, unknown>[]> {
    const client = await admin();
    try {
      return (await client.query(sql)).rows;
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    if (!runs) return;
    let url = serverUrl;
    if (server !== 'PostgreSQL') {
      const database = await createDevDatabase();
      closeServer = () => database.close();
      url = database.connectionString;
    }
    admin = async () => {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      return client;
    };
    proxy = await startRecordingProxy(url);
    await ask(`DROP TABLE IF EXISTS ${TABLES}`);
    await ask(
      `CREATE TABLE held_begin_order (id int PRIMARY KEY, freight int NOT NULL CHECK (freight < ${TOO_MUCH}))`,
    );
    await ask(
      `CREATE TABLE held_begin_item (id int PRIMARY KEY, "orderId" int NOT NULL REFERENCES held_begin_order, cents int NOT NULL CHECK (cents < ${TOO_MUCH}))`,
    );
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    if (runs) await ask(`TRUNCATE ${TABLES}`);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    if (!runs) return;
    await ask(`DROP TABLE ${TABLES}`);
    await proxy.close();
    await closeServer();
  }, timeouts.spinUpPpgDev);

  const stored = async () => {
    const [orders, items] = [
      await ask('SELECT id FROM held_begin_order ORDER BY id'),
      await ask('SELECT id FROM held_begin_item ORDER BY id'),
    ];
    return { orders: orders.map(({ id }) => id), items: items.map(({ id }) => id) };
  };

  function open(options: Pick<Options, 'cursor' | 'middleware'> = {}) {
    const db = postgres({ contract, url: proxy.url, verifyContractSignature: false, ...options });
    cleanups.push(() => db.close());
    return db;
  }

  type Orders = Pick<ReturnType<typeof open>, 'orm'>;

  const createOrder = (
    { orm }: Orders,
    id: number,
    { freight = 1, cents = 1 }: { readonly freight?: number; readonly cents?: number } = {},
  ) =>
    orm.public.Order.create({
      id,
      freight,
      items: (items) => items.create([{ id: id * 10, cents }]),
    });

  /** The first transaction of a connection sends its `BEGIN` separately, so tests of a joined one come after it. */
  async function openAndLearn(...args: Parameters<typeof open>) {
    const db = open(...args);
    await createOrder(db, 1);
    proxy.interfere();
    return db;
  }

  describe.runIf(runs)('sends BEGIN', () => {
    it.each([
      { read: 'without a cursor', cursor: undefined, sent: ['BEGIN+INSERT', 'INSERT', 'COMMIT'] },
      { read: 'with a cursor', cursor: {}, sent: ['BEGIN', 'INSERT', 'INSERT', 'COMMIT'] },
    ])(
      'as the driver can: $read',
      async ({ cursor, sent }) => {
        const db = await openAndLearn(cursor === undefined ? {} : { cursor });

        const created = await createOrder(db, 2);

        expect({ created, sent: proxy.sent(), stored: await stored() }).toEqual({
          created: { id: 2, freight: 1 },
          sent,
          stored: { orders: [1, 2], items: [10, 20] },
        });
      },
      timeouts.databaseOperation,
    );

    it(
      'with a first statement that reads',
      async () => {
        const db = await openAndLearn();

        await db.orm.public.Order.where((order) => order.freight.eq(1)).updateFirst({
          freight: 7,
          items: (items) => items.create([{ id: 11, cents: 1 }]),
        });

        expect(proxy.sent()[0]).toBe('BEGIN+SELECT');
        expect(await ask('SELECT freight FROM held_begin_order')).toEqual([{ freight: 7 }]);
        expect(await stored()).toEqual({ orders: [1], items: [10, 11] });
      },
      timeouts.databaseOperation,
    );

    it(
      'by itself for db.transaction(), and a SAVEPOINT by itself for a write inside it',
      async () => {
        const db = await openAndLearn();

        await db.transaction((tx) => createOrder(tx, 2));

        expect(proxy.sent()).toEqual([
          'BEGIN',
          'SAVEPOINT',
          'INSERT',
          'INSERT',
          'RELEASE SAVEPOINT',
          'COMMIT',
        ]);
        expect(await stored()).toEqual({ orders: [1, 2], items: [10, 20] });
      },
      timeouts.databaseOperation,
    );

    it(
      'by itself on a serverless client',
      async () => {
        const db = await postgresServerless({ contract, verifyContractSignature: false }).connect({
          url: proxy.url,
        });
        cleanups.push(() => db.close());
        await createOrder(db, 1);
        proxy.interfere();

        await createOrder(db, 2);

        expect(proxy.sent()).toEqual(['BEGIN', 'INSERT', 'INSERT', 'COMMIT']);
      },
      timeouts.databaseOperation,
    );
  });

  describe.runIf(runs)('stores nothing and leaves a usable client', () => {
    it.each([
      { which: 'first', order: { freight: TOO_MUCH }, sent: ['BEGIN+INSERT', 'ROLLBACK'] },
      { which: 'last', order: { cents: TOO_MUCH }, sent: ['BEGIN+INSERT', 'INSERT', 'ROLLBACK'] },
    ])(
      'when the server refuses the $which statement',
      async ({ order, sent }) => {
        const db = await openAndLearn();

        await expect(createOrder(db, 2, order)).rejects.toMatchObject({ sqlState: '23514' });

        expect(proxy.sent()).toEqual(sent);
        await createOrder(db, 3);
        expect(await stored()).toEqual({ orders: [1, 3], items: [10, 30] });
      },
      timeouts.databaseOperation,
    );

    it(
      'when a middleware refuses the first statement, of which nothing is sent',
      async () => {
        const refusal = new Error('refused');
        let refuse = false;
        const db = await openAndLearn({
          middleware: [
            {
              name: 'refuser',
              familyId: 'sql',
              async activityStarted({ kind }) {
                if (refuse && kind === 'statement') throw refusal;
              },
            },
          ],
        });

        refuse = true;
        await expect(createOrder(db, 2)).rejects.toBe(refusal);
        refuse = false;

        expect(proxy.sent()).toEqual([]);
        await createOrder(db, 3);
        expect(await stored()).toEqual({ orders: [1, 3], items: [10, 30] });
      },
      timeouts.databaseOperation,
    );

    it.each<{ what: string; interference: Interference; error: object }>([
      {
        what: 'the connection is lost before the server gets BEGIN',
        interference: { text: 'BEGIN', does: 'cut before the server gets it' },
        error: { name: 'SqlConnectionError' },
      },
      {
        what: 'the connection is lost before the client gets the answer to BEGIN',
        interference: { text: 'BEGIN', does: 'cut before the client gets the answer' },
        error: { name: 'SqlConnectionError' },
      },
      {
        what: 'the server refuses BEGIN',
        interference: { text: 'BEGIN', does: 'garble', into: 'BEGUN' },
        error: { sqlState: '42601' },
      },
      {
        what: 'the connection is lost at the last statement',
        interference: { text: 'held_begin_item', does: 'cut before the client gets the answer' },
        error: {
          code: 'RUNTIME.TRANSACTION_ROLLBACK_FAILED',
          cause: { name: 'SqlConnectionError' },
        },
      },
    ])(
      'when $what',
      async ({ interference, error }) => {
        const db = await openAndLearn();

        proxy.interfere(interference);
        await expect(createOrder(db, 2)).rejects.toMatchObject(error);

        await createOrder(db, 3);
        await vi.waitFor(async () =>
          expect(await stored()).toEqual({ orders: [1, 3], items: [10, 30] }),
        );
      },
      timeouts.databaseOperation,
    );
  });

  it.runIf(runs)(
    'shows a middleware the statement and the transaction that failed together',
    async () => {
      const events: string[] = [];
      const db = await openAndLearn({ middleware: [recorder(events)] });
      events.length = 0;

      proxy.interfere({ text: 'BEGIN', does: 'cut before the server gets it' });
      await expect(createOrder(db, 2)).rejects.toMatchObject({ name: 'SqlConnectionError' });

      expect(events).toEqual([
        'orm-call started',
        'transaction started',
        'statement started',
        'statement ended failed',
        'transaction ended failed',
        'statement finalized rolled-back',
        'transaction finalized rolled-back',
        'orm-call ended failed',
        'orm-call finalized unknown',
      ]);
    },
    timeouts.databaseOperation,
  );
});
