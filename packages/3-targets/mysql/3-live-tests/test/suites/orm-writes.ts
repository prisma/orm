import type { SqlMiddleware } from '@internal/sql-runtime';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { exampleDatabase, exampleTablesDdl, withSeededDatabase } from '../live-database';
import type { LiveServer } from '../live-server';

function recorder(statements: string[]): SqlMiddleware {
  const record = async (plan: { readonly sql: string }) => {
    statements.push(plan.sql);
    return undefined;
  };
  return { name: 'statement-recorder', intercept: { onQuery: record, onExecute: record } };
}

export function describeOrmWrites(server: LiveServer): void {
  describe(`${server.displayName} writes through the ORM`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    it('creates a row and reads it back by the id the database generated', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        expect(await db.orm.User.create({ email: 'a@example.com', role: 'USER' })).toEqual({
          id: 1,
          email: 'a@example.com',
          role: 'USER',
        });
        expect(statements).toEqual([
          'INSERT INTO `User` (`email`, `role`) VALUES (?1, ?2)',
          'SELECT `User`.`email` AS `email`, `User`.`id` AS `id`, `User`.`role` AS `role` FROM `User` WHERE `User`.`id` = ?1',
        ]);
      });
    });

    it('creates a row with an explicit id of 0, as Postgres stores it', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        expect(
          await db.orm.User.create({ id: 0, email: 'zero@example.com', role: 'USER' }),
        ).toEqual({
          id: 0,
          email: 'zero@example.com',
          role: 'USER',
        });
      });
    });

    it('creates rows with and without generated ids, and refuses to return several generated ids', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const rows = [
          { email: 'a@example.com', role: 'USER' },
          { email: 'b@example.com', role: 'ADMIN' },
        ] as const;
        await expect(db.orm.User.createAll(rows)).rejects.toThrow(
          expect.objectContaining({ code: 'ORM.CAPABILITY_MISSING' }),
        );
        expect({
          counted: await db.orm.User.createAndCount(rows),
          explicit: await db.orm.User.createAll([
            { id: 10, email: 'c@example.com', role: 'USER' },
            { id: 11, email: 'd@example.com', role: 'USER' },
          ]),
          one: await db.orm.User.createAll([{ email: 'e@example.com', role: 'USER' }]),
        }).toEqual({
          counted: 2,
          explicit: [
            { id: 10, email: 'c@example.com', role: 'USER' },
            { id: 11, email: 'd@example.com', role: 'USER' },
          ],
          one: [{ id: 12, email: 'e@example.com', role: 'USER' }],
        });
      });
    });

    it('createAll returns the rows it was given, in any order', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        expect(
          (
            await db.orm.User.createAll([
              { id: 12, email: 'c@example.com', role: 'USER' },
              { id: 11, email: 'b@example.com', role: 'USER' },
              { id: 10, email: 'a@example.com', role: 'USER' },
            ])
          )
            .map((user) => user.id)
            .sort((a, b) => a - b),
        ).toEqual([10, 11, 12]);
      });
    });

    it('createAll returns rows keyed by a DATETIME(3) with milliseconds, in any order', async () => {
      const seeded = [
        'CREATE TABLE `Tick` (`at` datetime(3) NOT NULL, `label` varchar(191) NOT NULL, PRIMARY KEY (`at`))',
      ];
      await withSeededDatabase(server, seeded, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const later = new Date('2024-01-02T03:04:05.678Z');
        const earlier = new Date('2024-01-02T03:04:05.123Z');
        const created = await db.orm.Tick.createAll([
          { at: later, label: 'later' },
          { at: earlier, label: 'earlier' },
        ]);
        expect([...created].sort((a, b) => a.at.getTime() - b.at.getTime())).toEqual([
          { at: earlier, label: 'earlier' },
          { at: later, label: 'later' },
        ]);
      });
    });

    it('an upsert whose conflict value differs from the stored row only in letter case returns that row', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        expect(
          await db.orm.User.upsert({
            create: { email: 'B@Example.com', role: 'USER' },
            update: { role: 'USER' },
            conflictOn: ['email'],
          }),
        ).toEqual({ id: 1, email: 'b@example.com', role: 'USER' });
      });
    });

    it('createAll reads back more rows than one statement takes, in any order', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const users = Array.from({ length: 1200 }, (_, index) => ({
          id: 1200 - index,
          email: `user${1200 - index}@example.com`,
          role: 'USER' as const,
        }));
        const created = await db.orm.User.createAll(users);
        expect([...created].sort((a, b) => a.id - b.id)).toEqual(
          [...users].sort((a, b) => a.id - b.id),
        );
      });
    });

    it('creates a user with posts, passing the generated id to them', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        expect(
          await db.orm.User.include('posts', (post) =>
            post.select('title').orderBy((p) => p.id.asc()),
          ).create({
            email: 'a@example.com',
            role: 'USER',
            posts: (posts) => posts.create([{ title: 'First' }, { title: 'Second' }]),
          }),
        ).toEqual({
          id: 1,
          email: 'a@example.com',
          role: 'USER',
          posts: [{ title: 'First' }, { title: 'Second' }],
        });
        expect(
          await db.orm.Post.create({
            title: 'Third',
            author: (author) => author.create({ email: 'b@example.com', role: 'ADMIN' }),
          }),
        ).toEqual({ id: 3, title: 'Third', authorId: 2 });
      });
    });

    it('updates, upserts and deletes users, writing the upsert the server takes', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        const user = await db.orm.User.create({ email: 'a@example.com', role: 'USER' });
        const upsertAdmin = () =>
          db.orm.User.upsert({
            create: { email: 'a@example.com', role: 'USER' },
            update: { role: 'ADMIN' },
            conflictOn: ['email'],
          });
        expect({
          updated: await db.orm.User.where({ id: user.id }).updateFirst({ role: 'ADMIN' }),
          missing: await db.orm.User.where({ id: 99 }).updateFirst({ role: 'ADMIN' }),
          upserted: await upsertAdmin(),
          created: await db.orm.User.upsert({
            create: { email: 'b@example.com', role: 'USER' },
            update: {},
            conflictOn: ['email'],
          }),
          existing: await db.orm.User.upsert({
            create: { email: 'b@example.com', role: 'ADMIN' },
            update: {},
            conflictOn: ['email'],
          }),
          counted: await db.orm.User.where({ role: 'USER' }).updateAndCount({ role: 'ADMIN' }),
          deleted: await db.orm.User.where({ id: user.id }).deleteFirst(),
          remaining: await db.orm.User.select('email', 'role').all(),
        }).toEqual({
          updated: { id: 1, email: 'a@example.com', role: 'ADMIN' },
          missing: null,
          upserted: { id: 1, email: 'a@example.com', role: 'ADMIN' },
          created: { id: 3, email: 'b@example.com', role: 'USER' },
          existing: { id: 3, email: 'b@example.com', role: 'USER' },
          counted: 1,
          deleted: { id: 1, email: 'a@example.com', role: 'ADMIN' },
          remaining: [{ email: 'b@example.com', role: 'ADMIN' }],
        });
        expect(statements).toContain(server.expected.upsertStatement);
      });
    });

    it('a write through a filtered collection writes rows inside the filter and rolls back a row outside it', async () => {
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const admins = db.orm.User.where({ role: 'ADMIN' });
        const outside = (problem: string) =>
          expect.objectContaining({
            code: 'ORM.ARGUMENT_INVALID',
            meta: expect.objectContaining({ problem }),
          });
        await expect(admins.create({ email: 'u@example.com', role: 'USER' })).rejects.toThrow(
          outside('row-outside-filter'),
        );
        const created = await admins.create({ email: 'a@example.com', role: 'ADMIN' });
        await db.orm.User.create({ email: 'b@example.com', role: 'USER' });
        await expect(
          admins.upsert({
            create: { email: 'b@example.com', role: 'ADMIN' },
            update: { role: 'ADMIN' },
            conflictOn: ['email'],
          }),
        ).rejects.toThrow(outside('existing-row-outside-filter'));
        await expect(
          admins.upsert({
            create: { email: 'a@example.com', role: 'ADMIN' },
            update: { role: 'USER' },
            conflictOn: ['email'],
          }),
        ).rejects.toThrow(outside('row-outside-filter'));
        expect({
          created,
          upserted: await admins.upsert({
            create: { email: 'a@example.com', role: 'ADMIN' },
            update: {},
            conflictOn: ['email'],
          }),
          stored: await db.orm.User.select('email', 'role')
            .orderBy((user) => user.email.asc())
            .all(),
        }).toEqual({
          created: { id: 2, email: 'a@example.com', role: 'ADMIN' },
          upserted: { id: 2, email: 'a@example.com', role: 'ADMIN' },
          stored: [
            { email: 'a@example.com', role: 'ADMIN' },
            { email: 'b@example.com', role: 'USER' },
          ],
        });
      });
    });

    it('updates and deletes every matching row and returns them', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        expect({
          updated: await db.orm.Post.where({ authorId: 1 })
            .select('id', 'title')
            .orderBy((post) => post.id.asc())
            .updateAll({ title: 'Edited' }),
          deleted: await db.orm.Post.where({ title: 'Edited' })
            .select('id')
            .orderBy((post) => post.id.asc())
            .deleteAll(),
          deletedCount: await db.orm.Post.where({ authorId: 2 }).deleteAndCount(),
          remaining: await db.orm.Post.all(),
        }).toEqual({
          updated: [
            { id: 1, title: 'Edited' },
            { id: 2, title: 'Edited' },
            { id: 3, title: 'Edited' },
          ],
          deleted: [{ id: 1 }, { id: 2 }, { id: 3 }],
          deletedCount: 1,
          remaining: [],
        });
      });
    });

    it('updateAll does not overwrite a row another writer moved out of its filter after it selected the rows', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url, other) => {
        const movesPostOneFirst: SqlMiddleware = {
          name: 'concurrent-writer',
          intercept: {
            async onExecute(plan) {
              if (plan.sql.startsWith('UPDATE')) {
                await other.query('UPDATE `Post` SET `authorId` = 2 WHERE `id` = 1');
              }
              return undefined;
            },
          },
        };
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [movesPostOneFirst],
        });
        const returned = await db.orm.Post.where({ authorId: 1 })
          .orderBy((post) => post.id.asc())
          .updateAll({ title: 'Edited' });
        expect({
          returned,
          stored: await db.orm.Post.orderBy((post) => post.id.asc()).all(),
        }).toEqual({
          returned: [
            { id: 1, title: 'Alpha', authorId: 2 },
            { id: 2, title: 'Edited', authorId: 1 },
            { id: 3, title: 'Edited', authorId: 1 },
          ],
          stored: [
            { id: 1, title: 'Alpha', authorId: 2 },
            { id: 2, title: 'Edited', authorId: 1 },
            { id: 3, title: 'Edited', authorId: 1 },
            { id: 4, title: 'Delta', authorId: 2 },
          ],
        });
      });
    });

    it('reads back, at READ COMMITTED, a value another session committed after the transaction first read', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url, other) => {
        const otherSessionSetsAdmin: SqlMiddleware = {
          name: 'concurrent-writer',
          intercept: {
            async onExecute(plan) {
              if (plan.sql.startsWith('UPDATE')) {
                await other.query("UPDATE `User` SET `role` = 'ADMIN' WHERE `id` = 3");
              }
              return undefined;
            },
          },
        };
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [otherSessionSetsAdmin],
        });
        expect(await db.orm.User.where({ id: 3 }).updateFirst({ role: 'ADMIN' })).toEqual({
          id: 3,
          email: 'c@example.com',
          role: 'ADMIN',
        });
      });
    });

    it('an upsert that collides on a unique index the contract does not list, while no row has the conflict values, fails and rolls back', async () => {
      const seeded = [
        ...exampleTablesDdl,
        "INSERT INTO `User` (`id`, `email`, `role`) VALUES (1, 'a@example.com', 'USER')",
        'CREATE UNIQUE INDEX `User_role_key` ON `User` (`role`)',
      ];
      await withSeededDatabase(server, seeded, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        await expect(
          db.orm.User.upsert({
            create: { email: 'new@example.com', role: 'USER' },
            update: { role: 'ADMIN' },
            conflictOn: ['email'],
          }),
        ).rejects.toMatchObject({
          code: 'ORM.MUTATION_ROW_MISSING',
          message: 'upsert() for model "User" did not find the row it wrote',
        });
        expect(await db.orm.User.all()).toEqual([{ id: 1, email: 'a@example.com', role: 'USER' }]);
      });
    });

    it('known gap: an upsert that collides on an unlisted unique index while a row has the conflict values updates the other row and succeeds', async () => {
      const seeded = [
        `CREATE TABLE \`User\` (
          \`id\` int NOT NULL AUTO_INCREMENT,
          \`handle\` varchar(20) NOT NULL DEFAULT 'h',
          \`email\` varchar(191) NOT NULL,
          \`role\` enum('USER','ADMIN') NOT NULL,
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`User_handle_key\` (\`handle\`),
          UNIQUE KEY \`User_email_key\` (\`email\`)
        )`,
        "INSERT INTO `User` (`id`, `handle`, `email`, `role`) VALUES (1, 'h', 'a@example.com', 'USER'), (2, 'other', 'b@example.com', 'USER')",
      ];
      await withSeededDatabase(server, seeded, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        expect({
          returned: await db.orm.User.upsert({
            create: { email: 'b@example.com', role: 'USER' },
            update: { role: 'ADMIN' },
            conflictOn: ['email'],
          }),
          stored: await db.orm.User.orderBy((user) => user.id.asc()).all(),
        }).toEqual({
          returned: { id: 2, email: 'b@example.com', role: 'USER' },
          stored: [
            { id: 1, email: 'a@example.com', role: 'ADMIN' },
            { id: 2, email: 'b@example.com', role: 'USER' },
          ],
        });
      });
    });

    it('a create fails with ORM.MUTATION_ROW_MISSING and rolls back when a middleware answers its insert without an insert id', async () => {
      const answersPostInserts: SqlMiddleware = {
        name: 'answers-post-inserts',
        intercept: {
          async onExecute(plan) {
            return plan.sql.startsWith('INSERT INTO `Post`')
              ? { stats: { affectedRows: 1 } }
              : undefined;
          },
        },
      };
      await withSeededDatabase(server, exampleTablesDdl, async (url) => {
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [answersPostInserts],
        });
        await expect(
          db.orm.Post.create({
            title: 'Hello',
            author: (author) => author.create({ email: 'a@example.com', role: 'USER' }),
          }),
        ).rejects.toMatchObject({
          code: 'ORM.MUTATION_ROW_MISSING',
          meta: expect.objectContaining({ phase: 'insert-id' }),
        });
        expect(await db.orm.User.all()).toEqual([]);
      });
    });

    it('updateAll and updateAndCount set a plain value, a column and raw SQL from a callback in one UPDATE', async () => {
      await withSeededDatabase(server, notes, async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        const updated = await db.orm.Note.where({ authorId: 1 })
          .select('id', 'body', 'summary', 'authorId')
          .orderBy((note) => note.id.asc())
          .updateAll((note, { fns }) => ({
            summary: note.body,
            body: 'Edited',
            authorId: fns.raw`${note.authorId} + 10`.returns('mysql/int@1'),
          }));
        const updatedStatements = statements.splice(0);
        const count = await db.orm.Note.where({ authorId: 2 }).updateAndCount((note, { fns }) => ({
          summary: note.body,
          body: 'Edited',
          authorId: fns.raw`${note.authorId} + 10`.returns('mysql/int@1'),
        }));
        const countStatements = statements.splice(0);
        expect({
          updated,
          updatedStatements,
          count,
          countStatements,
          stored: await db.orm.Note.orderBy((note) => note.id.asc()).all(),
        }).toEqual({
          updated: [
            { id: 1, body: 'Edited', summary: 'a', authorId: 11 },
            { id: 2, body: 'Edited', summary: 'b', authorId: 11 },
          ],
          updatedStatements: [
            'SELECT `Note`.`id` AS `id` FROM `Note` WHERE `Note`.`authorId` = ?1',
            'UPDATE `Note` SET `summary` = `Note`.`body`, `body` = ?1, `authorId` = `Note`.`authorId` + 10 WHERE (`Note`.`authorId` = ?2 AND `Note`.`id` IN (?3, ?4))',
            'SELECT `Note`.`id` AS `id`, `Note`.`body` AS `body`, `Note`.`summary` AS `summary`, `Note`.`authorId` AS `authorId` FROM `Note` WHERE `Note`.`id` IN (?1, ?2)',
          ],
          count: 1,
          countStatements: [
            'UPDATE `Note` SET `summary` = `Note`.`body`, `body` = ?1, `authorId` = `Note`.`authorId` + 10 WHERE `Note`.`authorId` = ?2',
          ],
          stored: [
            { id: 1, body: 'Edited', summary: 'a', authorId: 11 },
            { id: 2, body: 'Edited', summary: 'b', authorId: 11 },
            { id: 3, body: 'Edited', summary: 'c', authorId: 12 },
          ],
        });
      });
    });

    it('updateAll refuses a callback that sets the key column by an expression, before any statement', async () => {
      await withSeededDatabase(server, notes, async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        const refusal = await db.orm.Note.where({ authorId: 1 })
          .updateAll((note, { fns }) => ({
            id: fns.raw`${note.id} + 10`.returns('mysql/int@1'),
          }))
          .then(
            () => undefined,
            (error: unknown) => error,
          );
        const sent = statements.splice(0);
        expect({
          refusal,
          sent,
          stored: await db.orm.Note.select('id', 'body', 'summary', 'authorId')
            .orderBy((note) => note.id.asc())
            .all(),
        }).toEqual({
          refusal: expect.objectContaining({ code: 'ORM.CAPABILITY_MISSING' }),
          sent: [],
          stored: [
            { id: 1, body: 'a', summary: null, authorId: 1 },
            { id: 2, body: 'b', summary: 's', authorId: 1 },
            { id: 3, body: 'c', summary: null, authorId: 2 },
          ],
        });
      });
    });

    it('updateFirst sets a plain value, a column and raw SQL from a callback and returns the row', async () => {
      await withSeededDatabase(server, notes, async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        const updated = await db.orm.Note.where({ id: 1 })
          .select('id', 'body', 'summary', 'authorId')
          .updateFirst((note, { fns }) => ({
            summary: note.body,
            body: 'Edited',
            authorId: fns.raw`${note.authorId} + 10`.returns('mysql/int@1'),
          }));
        const sent = statements.splice(0);
        expect({
          updated,
          sent,
          stored: await db.orm.Note.orderBy((note) => note.id.asc()).all(),
        }).toEqual({
          updated: { id: 1, body: 'Edited', summary: 'a', authorId: 11 },
          sent: [
            'SELECT `Note`.`id` AS `id` FROM `Note` WHERE `Note`.`id` = ?1',
            'UPDATE `Note` SET `summary` = `Note`.`body`, `body` = ?1, `authorId` = `Note`.`authorId` + 10 WHERE (`Note`.`id` = ?2 AND `Note`.`id` = ?3)',
            'SELECT `Note`.`id` AS `id`, `Note`.`body` AS `body`, `Note`.`summary` AS `summary`, `Note`.`authorId` AS `authorId` FROM `Note` WHERE `Note`.`id` = ?1',
          ],
          stored: [
            { id: 1, body: 'Edited', summary: 'a', authorId: 11 },
            { id: 2, body: 'b', summary: 's', authorId: 1 },
            { id: 3, body: 'c', summary: null, authorId: 2 },
          ],
        });
      });
    });

    it('updateFirst refuses a callback that sets the key column by an expression, before any statement', async () => {
      await withSeededDatabase(server, notes, async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        const refusal = await db.orm.Note.where({ id: 1 })
          .updateFirst((note, { fns }) => ({
            id: fns.raw`${note.id} + 10`.returns('mysql/int@1'),
          }))
          .then(
            () => undefined,
            (error: unknown) => error,
          );
        const sent = statements.splice(0);
        expect({
          refusal,
          sent,
          stored: await db.orm.Note.select('id', 'body', 'summary', 'authorId')
            .orderBy((note) => note.id.asc())
            .all(),
        }).toEqual({
          refusal: expect.objectContaining({ code: 'ORM.CAPABILITY_MISSING' }),
          sent: [],
          stored: [
            { id: 1, body: 'a', summary: null, authorId: 1 },
            { id: 2, body: 'b', summary: 's', authorId: 1 },
            { id: 3, body: 'c', summary: null, authorId: 2 },
          ],
        });
      });
    });

    it("a relation's updateAll and updateFirst set a plain value, a column and raw SQL from a callback in one UPDATE", async () => {
      await withSeededDatabase(server, [...notes, ...authors], async (url) => {
        const statements: string[] = [];
        await using db = server.client({
          url,
          verifyContractSignature: false,
          middleware: [recorder(statements)],
        });
        const author = db.orm.Author.where({ id: 1 });
        const updatedAll = await author.updateFirst({
          notes: (notes) =>
            notes.where({ body: 'a' }).updateAll((note, { fns }) => ({
              summary: note.body,
              body: 'Edited',
              id: fns.raw`${note.id} + 10`.returns('mysql/int@1'),
            })),
        });
        const updated = await author.updateFirst({
          notes: (notes) =>
            notes.where({ id: 2 }).updateFirst((note, { fns }) => ({
              summary: note.body,
              body: 'Edited',
              id: fns.raw`${note.id} + 10`.returns('mysql/int@1'),
            })),
        });
        const sent = statements.splice(0);
        expect({
          updatedAll,
          updated,
          sent,
          stored: await db.orm.Note.select('id', 'body', 'summary', 'authorId')
            .orderBy((note) => note.id.asc())
            .all(),
        }).toEqual({
          updatedAll: { id: 1 },
          updated: { id: 1 },
          sent: [
            findAuthor,
            `${nestedSet} WHERE (\`Note\`.\`body\` = ?2 AND \`Note\`.\`authorId\` = ?3)`,
            findAuthor,
            'SELECT `Note`.`id` AS `id` FROM `Note` WHERE (`Note`.`id` = ?1 AND `Note`.`authorId` = ?2) LIMIT 1',
            `${nestedSet} WHERE (\`Note\`.\`id\` = ?2 AND \`Note\`.\`id\` = ?3 AND \`Note\`.\`authorId\` = ?4)`,
          ],
          stored: [
            { id: 3, body: 'c', summary: null, authorId: 2 },
            { id: 11, body: 'Edited', summary: 'a', authorId: 1 },
            { id: 12, body: 'Edited', summary: 'b', authorId: 1 },
          ],
        });
      });
    });
  });
}

const findAuthor = 'SELECT `Author`.`id` AS `id` FROM `Author` WHERE `Author`.`id` = ?1';
const nestedSet =
  'UPDATE `Note` SET `summary` = `Note`.`body`, `body` = ?1, `id` = `Note`.`id` + 10';

const authors = [
  'CREATE TABLE `Author` (`id` int NOT NULL, PRIMARY KEY (`id`))',
  'INSERT INTO `Author` VALUES (1), (2)',
];

const notes = [
  'CREATE TABLE `Note` (`id` int NOT NULL, `body` varchar(191) NOT NULL, `summary` varchar(191) NULL, `authorId` int NOT NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Note` VALUES (1, 'a', NULL, 1), (2, 'b', 's', 1), (3, 'c', NULL, 2)",
];
