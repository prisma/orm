import type { MysqlTransactionContext } from '@internal/mysql/runtime';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { LiveContract } from '#live-types';
import { exampleDatabase, withSeededDatabase } from '../live-database';
import type { LiveServer } from '../live-server';

type Tx = MysqlTransactionContext<LiveContract>;

const create = (tx: Tx, id: number, email: string) =>
  tx.orm.User.select('id').create({ id, email, role: 'USER' });

const emails = async (q: Pick<Tx, 'orm'>) =>
  (
    await q.orm.User.select('email')
      .where((user) => user.id.gte(10))
      .orderBy((user) => user.id.asc())
      .all()
  ).map((user) => user.email);

const createWithAuthor = (tx: Tx, id: number, title: string, authorId: number) =>
  tx.orm.Post.select('id').create({
    id,
    title,
    author: (author) =>
      author.create({ id: authorId, email: `${title}@nested.example`, role: 'USER' }),
  });

export function describeNestedTransactions(server: LiveServer): void {
  describe(`tx.transaction on ${server.displayName}`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    it('passes the facade context to the nested callback and commits the work around the nested transaction that threw', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 1 },
        });
        let inside: string[] = [];
        await db.transaction(async (tx) => {
          await create(tx, 10, 'a@nested.example');
          await tx
            .transaction(async (inner) => {
              await create(inner, 11, 'b@nested.example');
              inside = await emails(inner);
              throw new Error('nope');
            })
            .catch(() => undefined);
          await create(tx, 12, 'c@nested.example');
        });

        expect({ inside, committed: await emails(db) }).toEqual({
          inside: ['a@nested.example', 'b@nested.example'],
          committed: ['a@nested.example', 'c@nested.example'],
        });
      });
    });

    it.each([true, false])(
      'ends a transaction and a nested one while a query in each is half read, and refuses to read on, with stream: %s',
      async (stream) => {
        await withSeededDatabase(server, exampleDatabase, async (url) => {
          await using db = server.client({
            url,
            verifyContractSignature: false,
            poolOptions: { max: 1 },
            stream,
          });
          const readUsers = (q: Pick<Tx, 'orm'>) =>
            q.orm.User.select('id').all()[Symbol.asyncIterator]();
          const { outer, nested } = await db.transaction(async (tx) => {
            const nested = await tx.transaction(async (inner) => {
              await create(inner, 10, 'a@nested.example');
              const reading = readUsers(inner);
              await reading.next();
              return { reading };
            });
            await create(tx, 11, 'b@nested.example');
            const outer = readUsers(tx);
            await outer.next();
            return { outer: { reading: outer }, nested };
          });

          for (const { reading } of [outer, nested]) {
            await expect(reading.next()).rejects.toMatchObject({
              code: 'RUNTIME.TRANSACTION_CLOSED',
            });
          }
          expect(await emails(db)).toEqual(['a@nested.example', 'b@nested.example']);
        });
      },
    );

    it('rolls back the innermost of three nested transactions and commits the middle and outer ones', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 1 },
        });
        let inside: string[] = [];
        await db.transaction(async (tx) => {
          await create(tx, 10, 'a@nested.example');
          await tx.transaction(async (middle) => {
            await create(middle, 11, 'b@nested.example');
            await middle
              .transaction(async (inner) => {
                await create(inner, 12, 'c@nested.example');
                inside = await emails(inner);
                throw new Error('nope');
              })
              .catch(() => undefined);
          });
        });

        expect({ inside, committed: await emails(db) }).toEqual({
          inside: ['a@nested.example', 'b@nested.example', 'c@nested.example'],
          committed: ['a@nested.example', 'b@nested.example'],
        });
      });
    });

    it('runs an ORM write of several statements in a savepoint, so a failed write leaves none of its rows and the transaction commits', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 1 },
        });
        await db.transaction(async (tx) => {
          await createWithAuthor(tx, 10, 'a', 10);
          await expect(createWithAuthor(tx, 10, 'b', 11)).rejects.toThrow(/Duplicate entry/);
          await createWithAuthor(tx, 12, 'c', 12);
        });

        expect({
          posts: await db.orm.Post.select('id', 'title', 'authorId')
            .where((post) => post.id.gte(10))
            .orderBy((post) => post.id.asc())
            .all(),
          users: await db.orm.User.select('id', 'email')
            .where((user) => user.id.gte(10))
            .orderBy((user) => user.id.asc())
            .all(),
        }).toEqual({
          posts: [
            { id: 10, title: 'a', authorId: 10 },
            { id: 12, title: 'c', authorId: 12 },
          ],
          users: [
            { id: 10, email: 'a@nested.example' },
            { id: 12, email: 'c@nested.example' },
          ],
        });
      });
    });

    it.each(['is rolled back', 'commits'] as const)(
      'stores a write sent before a nested transaction whenever it was reported as done, when the nested one %s',
      async (nested) => {
        await withSeededDatabase(server, exampleDatabase, async (url) => {
          await using db = server.client({
            url,
            verifyContractSignature: false,
            poolOptions: { max: 1 },
          });
          const failure = new Error('undo');
          const done: number[] = [];
          for (let turns = 0; turns < 80; turns++) {
            const id = 100 + turns;
            await db.transaction(async (tx) => {
              const write = Promise.resolve(
                tx.orm.User.createAndCount([{ id, email: `${id}@nested.example`, role: 'USER' }]),
              ).then(
                () => done.push(id),
                (error: unknown) =>
                  expect(error).toMatchObject({ code: 'RUNTIME.TRANSACTION_SUSPENDED' }),
              );
              for (let turn = 0; turn < turns; turn++) await undefined;
              await tx
                .transaction(async () => {
                  await write;
                  if (nested === 'is rolled back') throw failure;
                })
                .catch((error: unknown) => expect(error).toBe(failure));
            });
          }

          const stored = await db.orm.User.select('id')
            .where((user) => user.id.gte(100))
            .orderBy((user) => user.id.asc())
            .all();
          expect(done).toContain(179);
          expect(stored.map(({ id }) => id)).toEqual(done);
        });
      },
    );

    it('lets a loop over rows of the transaction run a nested transaction and a nested create for each row', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 1 },
        });
        await db.transaction(async (tx) => {
          const rows = tx.orm.User.select('id')
            .where((user) => user.id.lte(2))
            .all();
          for await (const { id } of rows) {
            await tx.transaction((inner) => create(inner, 10 + id, `c${id}@nested.example`));
            await createWithAuthor(tx, 20 + id, `d${id}`, 20 + id);
          }
        });

        expect(await emails(db)).toEqual([
          'c1@nested.example',
          'c2@nested.example',
          'd1@nested.example',
          'd2@nested.example',
        ]);
      });
    });

    it('with stream, runs a nested transaction after a loop left with break, and ends a loop that waits for itself at the timeout', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 1 },
          stream: true,
        });
        await db.transaction(async (tx) => {
          for await (const _ of tx.orm.User.select('id').all()) break;
          await tx.transaction((inner) => create(inner, 10, 'a@nested.example'));
        });
        await expect(
          db.transaction(
            async (tx) => {
              for await (const { id } of tx.orm.User.select('id').all()) {
                await tx.transaction((inner) => create(inner, 20 + id, `b${id}@nested.example`));
              }
            },
            { timeout: 300 },
          ),
        ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' });

        expect(await emails(db)).toEqual(['a@nested.example']);
      });
    });

    it('tells a query that waits when db.transaction() runs out of time that Prisma closed the connection', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 1 },
          stream: true,
        });
        let waiting: Promise<unknown> = Promise.resolve();
        const transaction = db.transaction(
          async (tx) => {
            for await (const _ of tx.orm.User.select('id').all()) {
              waiting = emails(tx).catch((error: unknown) => error);
              await waiting;
            }
          },
          { timeout: 300 },
        );

        await expect(transaction).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' });
        expect(await waiting).toMatchObject({
          code: 'DRIVER.NOT_CONNECTED',
          message: `${server.displayName} connection was released`,
          why: expect.stringContaining('so does Prisma when db.transaction() runs out of time'),
          nextActions: [
            { kind: 'edit-file', label: expect.stringContaining('If you took the connection') },
            { kind: 'user-choice', label: expect.stringContaining('longer timeout') },
          ],
        });
      });
    });

    it('keeps a statement sent on a held connection before a transaction that rolls back there', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          poolOptions: { max: 2 },
        });
        const connection = await db.runtime().connection();
        const done: string[] = [];
        try {
          for (let turns = 0; turns < 80; turns++) {
            const email = `${100 + turns}@nested.example`;
            const write = connection
              .execute(
                db.raw
                  .sql`INSERT INTO User (id, email, role) VALUES (${100 + turns}, ${email}, 'USER')`
                  .affectedCount()
                  .build(),
              )
              .then(() => done.push(email));
            for (let turn = 0; turn < turns; turn++) await undefined;
            const transaction = await connection.transaction();
            await write;
            await transaction.rollback();
          }
        } finally {
          await connection.release();
        }

        expect(done.length).toBe(80);
        expect(await emails(db)).toEqual(done);
      });
    });
  });
}
