import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import sqliteAdapter from '@internal/adapter-sqlite/runtime';
import { soleDomainNamespaceId } from '@internal/contract/types';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import { Collection } from '@internal/sql-orm-client';
import {
  createExecutionContext,
  createSqlExecutionStack,
  type SqlMiddleware,
} from '@internal/sql-runtime';
import {
  defineContract,
  field,
  model,
  rel,
  sqlite3_38,
  sqliteDriver as sqliteDriverCapabilities,
} from '@internal/sqlite/contract-builder';
import { SqliteRuntimeImpl } from '@internal/sqlite/runtime';
import sqliteTarget from '@internal/target-sqlite/runtime';
import { InvariantError } from '@internal/utils/invariant-error';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';

const User = model('User', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    name: field.column(textColumn),
    email: field.column(textColumn).unique(),
  },
}).sql({ table: 'users' });

const Post = model('Post', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    userId: field.column(integerNumberColumn).column('user_id'),
    title: field.column(textColumn),
    views: field.column(integerNumberColumn),
  },
}).sql({ table: 'posts' });

const contract = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriverCapabilities],
  models: {
    User: User.relations({ posts: rel.hasMany(() => Post, { by: 'userId' }) }).sql({
      table: 'users',
    }),
    Post,
  },
});

const schemaSql = `
  create table users (id integer primary key, name text not null, email text not null unique);
  insert into users values (1, 'Ada', 'ada@example.com'), (2, 'Grace', 'grace@example.com');
  create table posts (id integer primary key, user_id integer not null, title text not null, views integer not null);
  insert into posts values (10, 1, 'A', 1), (11, 1, 'B', 2), (20, 2, 'C', 1);
`;

interface Harness {
  readonly users: Collection<typeof contract, 'User'>;
  readonly statements: string[];
  readonly database: DatabaseSync;
  rows(): unknown[];
}

async function withSqlite(fn: (harness: Harness) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'orm-unique-key-writes-'));
  const path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(schemaSql);
  const statements: string[] = [];
  const record = async (plan: { readonly sql: string }) => {
    statements.push(plan.sql);
    return undefined;
  };
  const recorder: SqlMiddleware = {
    name: 'statement-recorder',
    intercept: { onQuery: record, onExecute: record },
  };
  const stack = createSqlExecutionStack({
    target: sqliteTarget,
    adapter: sqliteAdapter,
    driver: sqliteDriver,
  });
  const context = createExecutionContext({ contract, stack });
  const { adapter, driver } = instantiateExecutionStack(stack);
  if (adapter === undefined || driver === undefined) {
    throw new InvariantError('SQLite execution stack is missing its adapter or driver');
  }
  await driver.connect({ kind: 'path', path });
  const runtime = new SqliteRuntimeImpl({
    context,
    adapter,
    driver,
    middleware: [recorder],
    closeRefusal: undefined,
  });
  try {
    await fn({
      users: new Collection({ runtime, context }, 'User', {
        namespaceId: soleDomainNamespaceId(contract.domain),
      }),
      statements,
      database,
      rows: () => database.prepare('select id, name from users order by id').all(),
    });
  } finally {
    await runtime.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('integration/updateFirst() and deleteFirst() by a unique key on SQLite', () => {
  it(
    'where({ id }).updateFirst() sends one statement and returns the updated row',
    async () => {
      await withSqlite(async ({ users, statements, rows }) => {
        const updated = await users
          .select('id', 'name')
          .where({ id: 1 })
          .updateFirst({ name: 'Ada Lovelace' });

        expect({ updated, statements: statements.length }).toEqual({
          updated: { id: 1, name: 'Ada Lovelace' },
          statements: 1,
        });
        expect(rows()).toEqual([
          { id: 1, name: 'Ada Lovelace' },
          { id: 2, name: 'Grace' },
        ]);
      });
    },
    timeouts.databaseOperation,
  );

  it(
    'whereUnique() on a unique column sends one statement for updateFirst() and returns the updated row',
    async () => {
      await withSqlite(async ({ users, statements }) => {
        const updated = await users
          .select('id', 'name')
          .whereUnique({ email: 'grace@example.com' })
          .updateFirst({ name: 'Grace Hopper' });

        expect({ updated, statements: statements.length }).toEqual({
          updated: { id: 2, name: 'Grace Hopper' },
          statements: 1,
        });
      });
    },
    timeouts.databaseOperation,
  );

  it(
    'where({ id }).deleteFirst() sends one statement and returns the deleted row',
    async () => {
      await withSqlite(async ({ users, statements, rows }) => {
        const deleted = await users.select('id', 'name').where({ id: 1 }).deleteFirst();

        expect({ deleted, statements: statements.length }).toEqual({
          deleted: { id: 1, name: 'Ada' },
          statements: 1,
        });
        expect(rows()).toEqual([{ id: 2, name: 'Grace' }]);
      });
    },
    timeouts.databaseOperation,
  );

  it(
    'updateFirst() and deleteFirst() by a condition that pins no key send two statements each',
    async () => {
      await withSqlite(async ({ users, statements, rows }) => {
        const updated = await users
          .select('id', 'name')
          .where({ name: 'Ada' })
          .updateFirst({ name: 'Ada Lovelace' });
        const deleted = await users.select('id', 'name').where({ name: 'Grace' }).deleteFirst();

        expect({ updated, deleted, statements: statements.length }).toEqual({
          updated: { id: 1, name: 'Ada Lovelace' },
          deleted: { id: 2, name: 'Grace' },
          statements: 4,
        });
        expect(rows()).toEqual([{ id: 1, name: 'Ada Lovelace' }]);
      });
    },
    timeouts.databaseOperation,
  );
});

describe('integration/updateAll and updateAndCount with a callback on SQLite', () => {
  it(
    'set a plain value, a column and raw SQL in one UPDATE',
    async () => {
      await withSqlite(async ({ users, statements }) => {
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name', 'email')
          .updateAll((u, { fns }) => ({
            name: 'Edited',
            email: u.name,
            id: fns.raw`${u.id} + 10`.returns('sqlite/integer@1'),
          }));
        const count = await users.where({ id: 2 }).updateAndCount((u, { fns }) => ({
          name: 'Edited',
          email: u.name,
          id: fns.raw`${u.id} + 10`.returns('sqlite/integer@1'),
        }));
        const sent = statements.splice(0);

        expect({ updated, count, sent, stored: await everyUser(users) }).toEqual({
          updated: [{ id: 11, name: 'Edited', email: 'Ada' }],
          count: 1,
          sent: [`${callbackSet} RETURNING "id", "name", "email"`, callbackSet],
          stored: [
            { id: 11, name: 'Edited', email: 'Ada' },
            { id: 12, name: 'Edited', email: 'Grace' },
          ],
        });
      });
    },
    timeouts.databaseOperation,
  );
});

describe('integration/updateFirst with a callback on SQLite', () => {
  it(
    'sets a plain value, a column and raw SQL in one UPDATE and returns the row',
    async () => {
      await withSqlite(async ({ users, statements }) => {
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name', 'email')
          .updateFirst((u, { fns }) => ({
            name: 'Edited',
            email: u.name,
            id: fns.raw`${u.id} + 10`.returns('sqlite/integer@1'),
          }));
        const sent = statements.splice(0);

        expect({ updated, sent, stored: await everyUser(users) }).toEqual({
          updated: { id: 11, name: 'Edited', email: 'Ada' },
          sent: [`${callbackSet} RETURNING "id", "name", "email"`],
          stored: [
            { id: 2, name: 'Grace', email: 'grace@example.com' },
            { id: 11, name: 'Edited', email: 'Ada' },
          ],
        });
      });
    },
    timeouts.databaseOperation,
  );
});

describe("integration/a relation's updateAll and updateFirst with a callback on SQLite", () => {
  it(
    'set a plain value, a column and raw SQL in one UPDATE of the related rows',
    async () => {
      await withSqlite(async ({ users, statements, database }) => {
        const selected = users.select('id', 'name');
        const updatedAll = await selected.where({ id: 1 }).updateFirst({
          posts: (posts) =>
            posts.where({ views: 1 }).updateAll((post, { fns }) => ({
              title: 'Edited',
              views: post.id,
              id: fns.raw`${post.id} + 100`.returns('sqlite/integer@1'),
            })),
        });
        const updated = await selected.where({ id: 1 }).updateFirst({
          posts: (posts) =>
            posts.where({ id: 11 }).updateFirst((post, { fns }) => ({
              title: 'Edited',
              views: post.id,
              id: fns.raw`${post.id} + 100`.returns('sqlite/integer@1'),
            })),
        });

        expect({
          updatedAll,
          updated,
          sent: statements.splice(0),
          stored: database.prepare('select id, user_id, title, views from posts order by id').all(),
        }).toEqual({
          updatedAll: { id: 1, name: 'Ada' },
          updated: { id: 1, name: 'Ada' },
          sent: [
            findUser,
            `${nestedSet} WHERE ("posts"."views" = ?2 AND "posts"."user_id" = ?3)`,
            findUser,
            'SELECT "posts"."id" AS "id" FROM "posts" WHERE ("posts"."id" = ?1 AND "posts"."user_id" = ?2) LIMIT 1',
            `${nestedSet} WHERE ("posts"."id" = ?2 AND "posts"."id" = ?3 AND "posts"."user_id" = ?4)`,
          ],
          stored: [
            { id: 20, user_id: 2, title: 'C', views: 1 },
            { id: 110, user_id: 1, title: 'Edited', views: 10 },
            { id: 111, user_id: 1, title: 'Edited', views: 11 },
          ],
        });
      });
    },
    timeouts.databaseOperation,
  );
});

const everyUser = (users: Harness['users']) =>
  users
    .select('id', 'name', 'email')
    .orderBy((u) => u.id.asc())
    .all();

const callbackSet =
  'UPDATE "users" SET "name" = ?1, "email" = "users"."name", "id" = "users"."id" + 10 WHERE "users"."id" = ?2';

const findUser =
  'SELECT "users"."id" AS "id", "users"."name" AS "name" FROM "users" WHERE "users"."id" = ?1';
const nestedSet =
  'UPDATE "posts" SET "title" = ?1, "views" = "posts"."id", "id" = "posts"."id" + 100';
