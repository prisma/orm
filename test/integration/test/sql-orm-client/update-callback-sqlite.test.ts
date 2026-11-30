import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import sqliteAdapter from '@internal/adapter-sqlite/runtime';
import { soleDomainNamespaceId } from '@internal/contract/types';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/execution';
import { Collection } from '@internal/sql-orm-client';
import {
  createExecutionContext,
  createSqlExecutionStack,
  type SqlMiddleware,
} from '@internal/sql-runtime';
import { defineContract, field, model } from '@internal/sqlite/contract-builder';
import { SqliteRuntimeImpl } from '@internal/sqlite/runtime';
import sqliteTarget from '@internal/target-sqlite/runtime';
import { InternalError } from '@internal/utils/internal-error';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';

const Post = model('Post', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    title: field.column(textColumn),
    slug: field.column(textColumn),
    userId: field.column(integerNumberColumn).column('user_id'),
    views: field.column(integerNumberColumn),
  },
}).sql({ table: 'posts' });

const contract = defineContract({ models: { Post } });

async function withSqlite(
  fn: (posts: Collection<typeof contract, 'Post'>, statements: string[]) => Promise<void>,
): Promise<unknown[]> {
  const directory = mkdtempSync(join(tmpdir(), 'orm-update-callback-'));
  const path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(`
    create table posts (id integer primary key, title text not null, slug text not null, user_id integer not null, views integer not null);
    insert into posts values (1, 'A', 'a', 1, 10), (2, 'B', 'b', 2, 20);
  `);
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
    throw new InternalError('SQLite execution stack is missing its adapter or driver');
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
    await fn(
      new Collection({ runtime, context }, 'Post', {
        namespaceId: soleDomainNamespaceId(contract.domain),
      }),
      statements,
    );
    return database.prepare('select * from posts order by id').all();
  } finally {
    await runtime.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

const set =
  'UPDATE "posts" SET "title" = ?1, "user_id" = "posts"."views", "views" = "posts"."views" + 1 WHERE "posts"."user_id" = ?2';

describe('integration/updateAll and updateAndCount with a callback on SQLite', () => {
  it(
    'set a plain value, a column and raw SQL in one UPDATE',
    async () => {
      const stored = await withSqlite(async (posts, statements) => {
        const updated = await posts
          .where({ userId: 1 })
          .select('id', 'title', 'userId', 'views')
          .updateAll((p, { fns }) => ({
            title: 'Edited',
            userId: p.views,
            views: fns.raw`${p.views} + 1`.returns('sqlite/integer@1'),
          }));
        const count = await posts.where({ userId: 2 }).updateAndCount((p, { fns }) => ({
          title: 'Edited',
          userId: p.views,
          views: fns.raw`${p.views} + 1`.returns('sqlite/integer@1'),
        }));

        expect({ updated, count, statements }).toEqual({
          updated: [{ id: 1, title: 'Edited', userId: 10, views: 11 }],
          count: 1,
          statements: [`${set} RETURNING "id", "title", "user_id", "views"`, set],
        });
      });
      expect(stored).toEqual([
        { id: 1, title: 'Edited', slug: 'a', user_id: 10, views: 11 },
        { id: 2, title: 'Edited', slug: 'b', user_id: 20, views: 21 },
      ]);
    },
    timeouts.databaseOperation,
  );

  it(
    'reads the values the row had before the update, so two columns assigned from each other swap',
    async () => {
      const stored = await withSqlite(async (posts) => {
        expect(
          await posts.where({ id: 1 }).updateAndCount((p) => ({ title: p.slug, slug: p.title })),
        ).toBe(1);
      });
      expect(stored).toEqual([
        { id: 1, title: 'a', slug: 'A', user_id: 1, views: 10 },
        { id: 2, title: 'B', slug: 'b', user_id: 2, views: 20 },
      ]);
    },
    timeouts.databaseOperation,
  );
});
