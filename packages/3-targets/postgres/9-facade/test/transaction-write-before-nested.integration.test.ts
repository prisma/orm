import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres, { type PostgresTransactionContext } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
type Tx = PostgresTransactionContext<Contract>;

const TURNS = 80;
const failure = new Error('undo');

async function takeTurns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn++) await undefined;
}

const user = (id: number) => ({ id, email: `${id}@example.com`, name: `${id}` });

const createWithAuthor = (tx: Tx, id: number) =>
  tx.orm.public.Post.select('id').create({
    id,
    title: `${id}`,
    views: 0,
    author: (author) => author.create(user(id)),
  });

describe('a statement on a transaction before a nested one opens, on postgres', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;
  let db: ReturnType<typeof postgres<Contract>>;

  const userIds = async () =>
    (await pool.query<{ id: number }>('SELECT id FROM users ORDER BY id')).rows.map(({ id }) => id);

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    db = postgres({ contract, pg: pool, verifyContractSignature: false });
    await pool.query(
      'CREATE TABLE users (id INT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INT)',
    );
    await pool.query(
      'CREATE TABLE posts (id INT PRIMARY KEY, title TEXT NOT NULL, user_id INT NOT NULL, views INT NOT NULL)',
    );
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db.close();
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('DELETE FROM posts');
    await pool.query('DELETE FROM users');
  });

  it.each(['is rolled back', 'commits'] as const)(
    'is stored whenever it was reported as done, when the nested transaction %s',
    async (nested) => {
      const done: number[] = [];
      for (let id = 0; id < TURNS; id++) {
        await db.transaction(async (tx) => {
          const write = Promise.resolve(tx.orm.public.User.createAndCount([user(id)])).then(
            () => done.push(id),
            (error: unknown) =>
              expect(error).toMatchObject({ code: 'RUNTIME.TRANSACTION_SUSPENDED' }),
          );
          await takeTurns(id);
          await tx
            .transaction(async () => {
              await write;
              if (nested === 'is rolled back') throw failure;
            })
            .catch((error: unknown) => expect(error).toBe(failure));
        });
      }

      expect(done).toContain(TURNS - 1);
      expect(await userIds()).toEqual(done);
    },
    timeouts.databaseOperation,
  );

  it('lets a loop over its rows run a nested transaction and a nested create for each row', async () => {
    await db.orm.public.User.createAndCount([user(1), user(2), user(3)]);

    await db.transaction(async (tx) => {
      for await (const { id } of tx.orm.public.User.select('id').all()) {
        await tx.transaction((inner) => inner.orm.public.User.createAndCount([user(10 + id)]));
        await createWithAuthor(tx, 20 + id);
      }
    });

    expect(await userIds()).toEqual([1, 2, 3, 11, 12, 13, 21, 22, 23]);
  });
});
