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

  const create = {
    'createAndCount()': (tx: Pick<Tx, 'orm'>, id: number) =>
      tx.orm.public.User.createAndCount([user(id)]),
    'create()': (tx: Pick<Tx, 'orm'>, id: number) =>
      tx.orm.public.User.select('id').create(user(id)),
  };

  it.each([
    ['createAndCount()', 'is rolled back'],
    ['createAndCount()', 'commits'],
    ['create()', 'is rolled back'],
    ['create()', 'commits'],
  ] as const)(
    '%s is stored whenever it was reported as done, when the nested transaction %s',
    async (method, nested) => {
      const done: number[] = [];
      for (let id = 0; id < TURNS; id++) {
        await db.transaction(async (tx) => {
          const write = Promise.resolve<unknown>(create[method](tx, id)).then(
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

  it('runs a create beside a nested create in Promise.all', async () => {
    await db.transaction((tx) => Promise.all([create['create()'](tx, 1), createWithAuthor(tx, 2)]));

    expect(await userIds()).toEqual([1, 2]);
  });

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

  it('with a cursor, runs a nested transaction after a loop that was left with break', async () => {
    const streaming = postgres({
      contract,
      pg: pool,
      verifyContractSignature: false,
      cursor: { batchSize: 1 },
    });
    await db.orm.public.User.createAndCount([user(1), user(2)]);

    await streaming.transaction(async (tx) => {
      for await (const _ of tx.orm.public.User.select('id').all()) break;
      await tx.transaction((inner) => create['createAndCount()'](inner, 3));
    });

    expect(await userIds()).toEqual([1, 2, 3]);
  });

  it('with a cursor, ends a loop that waits for its own nested transaction at the timeout', async () => {
    const streaming = postgres({
      contract,
      pg: pool,
      verifyContractSignature: false,
      cursor: { batchSize: 1 },
    });
    await db.orm.public.User.createAndCount([user(1), user(2)]);

    await expect(
      streaming.transaction(
        async (tx) => {
          for await (const { id } of tx.orm.public.User.select('id').all()) {
            await tx.transaction((inner) => create['createAndCount()'](inner, 10 + id));
          }
        },
        { timeout: 300 },
      ),
    ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' });

    expect(await userIds()).toEqual([1, 2]);
  });

  it(
    'keeps a statement sent on a held connection before a transaction that rolls back there',
    async () => {
      const connection = await db.runtime().connection();
      const done: number[] = [];
      try {
        for (let id = 0; id < TURNS; id++) {
          const write = connection
            .execute(
              db.raw.sql`INSERT INTO users (id, email, name) VALUES (${id}, 'a', 'a')`
                .affectedCount()
                .build(),
            )
            .then(() => done.push(id));
          await takeTurns(id);
          const transaction = await connection.transaction();
          await write;
          await transaction.rollback();
        }
      } finally {
        await connection.release();
      }

      expect(done.length).toBe(TURNS);
      expect(await userIds()).toEqual(done);
    },
    timeouts.databaseOperation,
  );

  it('begins a transaction for each row read on a held connection, while another call waits for the only pooled one', async () => {
    await db.orm.public.User.createAndCount([user(1), user(2)]);
    const checked = postgres({ contract, pg: pool });
    const connection = await checked.runtime().connection();
    const waiting = checked.orm.public.User.select('id').all().toArray();
    for await (const { id } of connection.query(
      checked.raw.sql`SELECT id FROM users ORDER BY id`.returnsRow({ id: 'pg/int4@1' }).build(),
    )) {
      const transaction = await connection.transaction();
      await transaction.execute(
        checked.raw.sql`INSERT INTO users (id, email, name) VALUES (${10 + id}, 'a', 'a')`
          .affectedCount()
          .build(),
      );
      await transaction.commit();
    }
    await connection.release();

    expect((await waiting).map(({ id }) => id).sort((a, b) => a - b)).toEqual([1, 2, 11, 12]);
  });

  it('settles a nested create beside an unanswered one when the callback throws, with a cursor', async () => {
    const streaming = postgres({
      contract,
      url: database.connectionString,
      verifyContractSignature: false,
      cursor: {},
      poolOptions: { max: 1 },
    });
    for (let turns = 0; turns < 30; turns += 3) {
      let nested: Promise<unknown> | undefined;
      await expect(
        streaming.transaction(async (tx) => {
          void Promise.resolve(create['create()'](tx, 100 + turns)).catch(() => {});
          await takeTurns(20);
          nested = Promise.allSettled([createWithAuthor(tx, 200 + turns)]);
          await takeTurns(turns);
          throw failure;
        }),
      ).rejects.toThrow();
      expect(await nested).toMatchObject([{ status: 'rejected' }]);
    }
    expect(await userIds()).toEqual([]);
  });

  it('begins a transaction on a held connection that is never without an unanswered statement', async () => {
    const connection = await db.runtime().connection();
    let running = true;
    const read = async () => {
      while (running) {
        await connection
          .query(db.raw.sql`SELECT 1 AS n`.returnsRow({ n: 'pg/int4@1' }).build())
          .toArray();
      }
    };
    const readers = [read(), read(), read()];
    try {
      await (await connection.transaction()).rollback();
    } finally {
      running = false;
      await Promise.all(readers);
      await connection.release();
    }
  });

  it('does not hand a connection on with a transaction open, when it is released while transaction() is pending', async () => {
    await create['createAndCount()'](db, 1);
    const connection = await db.runtime().connection();
    const duplicate = connection.execute(
      db.raw.sql`INSERT INTO users (id, email, name) VALUES (1, 'a', 'a')`.affectedCount().build(),
    );
    const beginning = Promise.allSettled([connection.transaction()]);
    await expect(duplicate).rejects.toMatchObject({ sqlState: '23505' });
    await connection.release();

    await create['createAndCount()'](db, 2);
    await beginning;
    const other = new pg.Client({ connectionString: database.connectionString });
    await other.connect();
    const { rows } = await other.query('SELECT id FROM users ORDER BY id');
    await other.end();
    expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
  });
});
