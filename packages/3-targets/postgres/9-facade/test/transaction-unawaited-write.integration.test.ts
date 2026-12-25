import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
} from '../src/exports/contract-builder';
import postgres from '../src/exports/runtime';

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Item: model('Item', {
      fields: { id: field.column({ codecId: 'pg/int4@1' }).id() },
    }).sql({ table: 'items' }),
  },
});

const open = (pool: pg.Pool) => postgres({ contract, pg: pool, verifyContractSignature: false });
type Transaction = Parameters<Parameters<ReturnType<typeof open>['transaction']>[0]>[0];

const failure = new Error('callback failed');

/** More turns of the microtask queue than any of the writes takes to reach the driver. */
const turns = Array.from({ length: 80 }, (_, turn) => turn);

async function takeTurns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn++) await undefined;
}

describe('a write that is not awaited in a transaction whose callback throws', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;
  let db: ReturnType<typeof open>;

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    await pool.query('CREATE TABLE items (id INT PRIMARY KEY)');
    db = open(pool);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db.close();
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  it.each<[string, (tx: Transaction, id: number) => PromiseLike<unknown>]>([
    ['create()', (tx, id) => tx.orm.public.Item.create({ id })],
    ['createAndCount()', (tx, id) => tx.orm.public.Item.createAndCount([{ id }])],
    [
      'a raw statement',
      (tx, id) =>
        tx.execute(tx.raw.sql`INSERT INTO items (id) VALUES (${id})`.affectedCount().build()),
    ],
  ])(
    'is never stored, however far %s has come when the callback throws',
    async (_, write) => {
      for (const turn of turns) {
        let written: Promise<unknown> = Promise.resolve();
        const run = db.transaction(async (tx) => {
          written = Promise.allSettled([write(tx, turn)]);
          await takeTurns(turn);
          throw failure;
        });
        await expect(run).rejects.toBe(failure);
        await written;
      }

      expect((await pool.query('SELECT id FROM items')).rows).toEqual([]);
    },
    timeouts.databaseOperation,
  );
});
