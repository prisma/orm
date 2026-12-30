import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
} from '../src/exports/contract-builder';
import postgres, { type PostgresCursorOptions } from '../src/exports/runtime';

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Item: model('Item', {
      fields: { id: field.column({ codecId: 'pg/int4@1' }).id() },
    }).sql({ table: 'items' }),
  },
});

const open = (pool: pg.Pool, reads: { readonly cursor?: PostgresCursorOptions }) =>
  postgres({ contract, pg: pool, verifyContractSignature: false, ...reads });
type Transaction = Parameters<Parameters<ReturnType<typeof open>['transaction']>[0]>[0];

const failure = new Error('callback failed');

const TURNS = 80;

async function takeTurns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn++) await undefined;
}

describe.each([
  ['without a cursor', {}],
  ['with a cursor', { cursor: {} }],
])('a write that is not awaited in a transaction whose callback throws, %s', (_, reads) => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;
  let db: ReturnType<typeof open>;
  const sent: string[] = [];

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    pool.on('connect', (client) => {
      const query = client.query.bind(client);
      vi.spyOn(client, 'query').mockImplementation(((...args: [{ text?: string }]) => {
        const text = typeof args[0] === 'string' ? args[0] : args[0].text;
        if (text !== undefined) sent.push(text);
        return Reflect.apply(query, client, args);
      }) as typeof client.query);
    });
    await pool.query('CREATE TABLE items (id INT PRIMARY KEY)');
    db = open(pool, reads);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db.close();
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  const writes: [
    string,
    (tx: Pick<Transaction, 'orm' | 'execute' | 'raw'>, id: number) => PromiseLike<unknown>,
  ][] = [
    ['create()', (tx, id) => tx.orm.public.Item.create({ id })],
    ['createAndCount()', (tx, id) => tx.orm.public.Item.createAndCount([{ id }])],
    [
      'a raw statement',
      (tx, id) =>
        tx.execute(tx.raw.sql`INSERT INTO items (id) VALUES (${id})`.affectedCount().build()),
    ],
  ];

  /** Lets the callback throw 0, 1, 2 … turns of the microtask queue after the write was called, and returns whether each write was sent. */
  async function throwAtEachTurn(
    write: (typeof writes)[number][1],
    run: (callback: (tx: Transaction) => Promise<never>) => Promise<unknown>,
  ): Promise<readonly boolean[]> {
    const wasSent: boolean[] = [];
    for (let turn = 0; turn < TURNS; turn++) {
      sent.length = 0;
      let written: Promise<unknown> = Promise.resolve();
      await run(async (tx) => {
        written = Promise.allSettled([write(tx, turn)]);
        await takeTurns(turn);
        throw failure;
      });
      await written;
      wasSent.push(sent.some((text) => text.startsWith('INSERT')));
    }
    return wasSent;
  }

  const stored = async () => (await pool.query('SELECT id FROM items')).rows;

  it.each(writes)(
    'is never stored, however far %s has come',
    async (_, write) => {
      const wasSent = await throwAtEachTurn(write, (callback) =>
        expect(db.transaction(callback)).rejects.toBe(failure),
      );

      expect(await stored()).toEqual([]);
      expect([wasSent.at(0), wasSent.at(-1)]).toEqual([false, true]);
    },
    timeouts.databaseOperation,
  );

  it.each(writes)(
    'is never stored when the callback is that of a nested transaction and the outer one commits, however far %s has come',
    async (_, write) => {
      const wasSent = await throwAtEachTurn(write, (callback) =>
        db.transaction((tx) => expect(tx.transaction(callback)).rejects.toBe(failure)),
      );

      expect(await stored()).toEqual([]);
      expect([wasSent.at(0), wasSent.at(-1)]).toEqual([false, true]);
    },
    timeouts.databaseOperation,
  );
});
