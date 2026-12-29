import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'pathe';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../1-target/test/fixtures/sqlite-contract.d';
import contractJson from '../../1-target/test/fixtures/sqlite-contract.json' with { type: 'json' };
import sqlite, { type SqliteTransactionContext } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';

const directory = mkdtempSync(join(tmpdir(), 'sqlite-nested-transactions-'));
const path = join(directory, 'dev.db');
const setup = new DatabaseSync(path);
setup.exec(
  'CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT NOT NULL, user_id INTEGER NOT NULL, views INTEGER NOT NULL)',
);
setup.exec(
  'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INTEGER)',
);
setup.close();

const db = sqlite({
  contract: contractFromJson<Contract>(contractJson),
  path,
  verifyContractSignature: false,
});

afterAll(async () => {
  await db.close();
  rmSync(directory, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.execute(db.raw.sql`DELETE FROM posts`.affectedCount().build());
  await db.execute(db.raw.sql`DELETE FROM users`.affectedCount().build());
});

const create = (tx: SqliteTransactionContext<Contract>, id: number, title: string) =>
  tx.orm.Post.select('id').create({ id, title, userId: 1, views: 0 });

const createWithAuthor = (
  tx: SqliteTransactionContext<Contract>,
  id: number,
  title: string,
  authorId: number,
) =>
  tx.orm.Post.select('id').create({
    id,
    title,
    views: 0,
    author: (author) => author.create({ id: authorId, email: `${title}@example.com`, name: title }),
  });

const titles = async (q: Pick<SqliteTransactionContext<Contract>, 'orm'>) =>
  (
    await q.orm.Post.select('title')
      .orderBy((post) => post.title.asc())
      .all()
  ).map((post) => post.title);

describe('tx.transaction on sqlite', () => {
  it('ends a transaction and a nested one while a query in each is half read, and refuses to read on', async () => {
    const readPosts = (q: Pick<SqliteTransactionContext<Contract>, 'orm'>) =>
      q.orm.Post.select('id').all()[Symbol.asyncIterator]();
    const { outer, nested } = await db.transaction(async (tx) => {
      const nested = await tx.transaction(async (inner) => {
        await create(inner, 1, 'A');
        await create(inner, 2, 'B');
        const reading = readPosts(inner);
        await reading.next();
        return { reading };
      });
      await create(tx, 3, 'C');
      const outer = readPosts(tx);
      await outer.next();
      return { outer: { reading: outer }, nested };
    });

    for (const { reading } of [outer, nested]) {
      await expect(reading.next()).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_CLOSED' });
    }
    expect(await titles(db)).toEqual(['A', 'B', 'C']);
  });

  it('passes the facade context to the nested callback and commits the work around the nested transaction that threw', async () => {
    let inside: string[] = [];
    await db.transaction(async (tx) => {
      await create(tx, 1, 'A');
      await tx
        .transaction(async (inner) => {
          await create(inner, 2, 'B');
          inside = await titles(inner);
          throw new Error('nope');
        })
        .catch(() => undefined);
      await create(tx, 3, 'C');
    });

    expect({ inside, committed: await titles(db) }).toEqual({
      inside: ['A', 'B'],
      committed: ['A', 'C'],
    });
  });

  it('rolls back the innermost of three nested transactions and commits the middle and outer ones', async () => {
    let inside: string[] = [];
    await db.transaction(async (tx) => {
      await create(tx, 1, 'A');
      await tx.transaction(async (middle) => {
        await create(middle, 2, 'B');
        await middle
          .transaction(async (inner) => {
            await create(inner, 3, 'C');
            inside = await titles(inner);
            throw new Error('nope');
          })
          .catch(() => undefined);
      });
    });

    expect({ inside, committed: await titles(db) }).toEqual({
      inside: ['A', 'B', 'C'],
      committed: ['A', 'B'],
    });
  });

  it('runs an ORM write of several statements in a savepoint, so a failed write leaves none of its rows and the transaction commits', async () => {
    await db.transaction(async (tx) => {
      await createWithAuthor(tx, 1, 'A', 1);
      await expect(createWithAuthor(tx, 1, 'B', 2)).rejects.toThrow(/UNIQUE constraint failed/);
      await createWithAuthor(tx, 3, 'C', 3);
    });

    expect({
      posts: await db.orm.Post.select('id', 'title', 'userId')
        .orderBy((post) => post.id.asc())
        .all(),
      users: await db.orm.User.select('id', 'name')
        .orderBy((user) => user.id.asc())
        .all(),
    }).toEqual({
      posts: [
        { id: 1, title: 'A', userId: 1 },
        { id: 3, title: 'C', userId: 3 },
      ],
      users: [
        { id: 1, name: 'A' },
        { id: 3, name: 'C' },
      ],
    });
  });

  it.each([
    ['createAndCount()', 'is rolled back'],
    ['createAndCount()', 'commits'],
    ['create()', 'is rolled back'],
    ['create()', 'commits'],
  ] as const)(
    'stores a %s sent before a nested transaction whenever it was reported as done, when the nested one %s',
    async (method, nested) => {
      const failure = new Error('undo');
      const done: number[] = [];
      for (let id = 0; id < 80; id++) {
        await db.transaction(async (tx) => {
          const write = Promise.resolve<unknown>(
            method === 'create()'
              ? create(tx, id, `${id}`)
              : tx.orm.Post.createAndCount([{ id, title: `${id}`, userId: 1, views: 0 }]),
          ).then(
            () => done.push(id),
            (error: unknown) =>
              expect(error).toMatchObject({ code: 'RUNTIME.TRANSACTION_SUSPENDED' }),
          );
          for (let turn = 0; turn < id; turn++) await undefined;
          await tx
            .transaction(async () => {
              await write;
              if (nested === 'is rolled back') throw failure;
            })
            .catch((error: unknown) => expect(error).toBe(failure));
        });
      }

      const stored = await db.orm.Post.select('id')
        .orderBy((post) => post.id.asc())
        .all();
      expect(done).toContain(79);
      expect(stored.map(({ id }) => id)).toEqual(done);
    },
  );

  it('lets a loop over rows of the transaction run a nested transaction and a nested create for each row', async () => {
    await db.transaction(async (tx) => {
      await create(tx, 1, 'A');
      await create(tx, 2, 'B');
      const rows = tx.orm.Post.select('id')
        .where((post) => post.id.lte(2))
        .all();
      for await (const { id } of rows) {
        await tx.transaction((inner) => create(inner, 10 + id, `C${id}`));
        await createWithAuthor(tx, 20 + id, `D${id}`, id);
      }
    });

    expect(await titles(db)).toEqual(['A', 'B', 'C1', 'C2', 'D1', 'D2']);
  });

  it('runs a create beside a nested create, however far apart they start, and a nested create for each row of a write', async () => {
    for (let id = 1; id <= 40; id++) {
      await db.transaction(async (tx) => {
        const written = create(tx, id, `A${id}`);
        const settled = Promise.allSettled([written]);
        for (let turn = 1; turn < id; turn++) await undefined;
        await createWithAuthor(tx, 100 + id, `B${id}`, id);
        expect(await settled).toEqual([{ status: 'fulfilled', value: { id } }]);
      });
    }
    await db.transaction(async (tx) => {
      const rows = tx.orm.Post.select('id')
        .where((post) => post.id.lte(2))
        .updateAll({ views: 1 });
      for await (const { id } of rows) await createWithAuthor(tx, 200 + id, `C${id}`, 200 + id);
    });

    expect((await titles(db)).length).toBe(82);
  });

  it('keeps a statement sent on a held connection before a transaction that rolls back there', async () => {
    const connection = await db.runtime().connection();
    const done: number[] = [];
    try {
      for (let id = 0; id < 80; id++) {
        const write = connection
          .execute(
            db.raw.sql`INSERT INTO posts (id, title, user_id, views) VALUES (${id}, 'a', 1, 0)`
              .affectedCount()
              .build(),
          )
          .then(() => done.push(id));
        for (let turn = 0; turn < id; turn++) await undefined;
        const transaction = await connection.transaction();
        await write;
        await transaction.rollback();
      }
    } finally {
      await connection.release();
    }

    expect(done.length).toBe(80);
    expect((await titles(db)).length).toBe(80);
  });
});
