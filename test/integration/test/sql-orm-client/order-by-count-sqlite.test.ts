import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import type { SqlMiddleware } from '@internal/sql-runtime';
import {
  defineContract,
  field,
  model,
  rel,
  sqlite3_38,
  sqliteDriver,
} from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it, vi } from 'vitest';

const UserBase = model('User', {
  fields: { id: field.column(integerNumberColumn).id(), name: field.column(textColumn) },
});
const Post = model('Post', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    userId: field.column(integerNumberColumn).column('user_id'),
    views: field.column(integerNumberColumn),
  },
}).sql({ table: 'posts' });
const User = UserBase.relations({ posts: rel.hasMany(() => Post, { by: 'userId' }) }).sql({
  table: 'users',
});
const contract = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  models: { User, Post },
});

const keepsSubquery: SqlMiddleware = {
  name: 'reads the tree',
  familyId: 'sql',
  beforeEncode: async () => undefined,
};

async function pagesOf(path: string, middleware: SqlMiddleware[]) {
  const sent = vi.spyOn(DatabaseSync.prototype, 'prepare');
  const db = sqlite({ contract, path, verifyContractSignature: false, middleware });
  try {
    const { User: users } = db.orm;
    const filtered = await users
      .where((u) => u.id.gt(2))
      .orderBy([(u) => u.posts.count((p) => p.views.gt(3)).desc(), (u) => u.id.asc()])
      .limit(5)
      .all();
    const all = await users
      .select('id')
      .orderBy([(u) => u.posts.count().asc({ nulls: 'last' }), (u) => u.id.asc()])
      .include('posts', (posts) => posts.select('id').orderBy((p) => p.id.desc()))
      .all();
    const joined = sent.mock.calls.filter(([sql]) =>
      sql.startsWith('WITH "__prisma_counts_0" AS MATERIALIZED'),
    );
    return { rows: { filtered, all }, joined: joined.length };
  } finally {
    await db.close();
    sent.mockRestore();
  }
}

describe('integration/order by a count of rows that no index finds, on SQLite', () => {
  it(
    'gives the rows that a count for each row gives',
    async () => {
      const directory = mkdtempSync(join(tmpdir(), 'orm-order-by-count-'));
      try {
        const path = join(directory, 'test.db');
        const database = new DatabaseSync(path);
        database.exec(`
          create table users (id integer primary key, name text not null);
          create table posts (id integer primary key, user_id integer not null, views integer not null);
          with recursive g(i) as (select 1 union all select i + 1 from g where i < 12)
            insert into users select i, 'user ' || i from g;
          with recursive g(i) as (select 1 union all select i + 1 from g where i < 50)
            insert into posts select i, 1 + (i * i) % 11, i % 7 from g;
        `);
        database.close();

        const joined = await pagesOf(path, []);
        const correlated = await pagesOf(path, [keepsSubquery]);

        expect({ joined: joined.joined, correlated: correlated.joined }).toEqual({
          joined: 2,
          correlated: 0,
        });
        expect(joined.rows.filtered).toHaveLength(5);
        expect(joined.rows).toEqual(correlated.rows);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    timeouts.databaseOperation,
  );
});
