import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn } from '@internal/adapter-sqlite/column-types';
import {
  defineContract,
  field,
  model,
  sqlite3_38,
  sqliteDriver,
} from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterAll, describe, expect, expectTypeOf, it } from 'vitest';

const Post = model('Post', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    views: field.column(integerNumberColumn),
    bonus: field.column(integerNumberColumn).optional(),
  },
}).sql({ table: 'posts' });

describe('integration: SQLite numeric operations', { timeout: timeouts.databaseOperation }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'pn-sqlite-numeric-operations-'));
  const path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(`
    create table posts (id integer primary key, views integer not null, bonus integer);
    insert into posts values (1, 10, 4), (2, 7, null);
  `);
  database.close();
  const db = sqlite({
    contract: defineContract({
      models: { Post },
      requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
    }),
    path,
    verifyContractSignature: false,
  });

  afterAll(async () => {
    await db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('computes the operations, a nested call and a nullable side in a select', async () => {
    const rows = await db.runtime().query(
      db.sql.posts
        .select((f, fns) => ({
          added: fns.add(f.views, f.bonus),
          subtracted: fns.subtract(f.views, 3),
          multiplied: fns.multiply(f.views, 2),
          nested: fns.multiply(fns.add(f.views, 1), 2),
        }))
        .orderBy('id')
        .build(),
    );

    expectTypeOf(rows).toEqualTypeOf<
      {
        added: number | null;
        subtracted: number;
        multiplied: number;
        nested: number;
      }[]
    >();
    expect(rows).toEqual([
      { added: 14, subtracted: 7, multiplied: 20, nested: 22 },
      { added: null, subtracted: 4, multiplied: 14, nested: 16 },
    ]);
  });

  it('divides as a real, and as an integer with integerDivide', async () => {
    const rows = await db.runtime().query(
      db.sql.posts
        .select((f, fns) => ({
          divided: fns.divide(f.views, 3),
          truncated: fns.integerDivide(f.views, 3),
          byColumn: fns.divide(f.views, f.bonus),
        }))
        .orderBy('id')
        .build(),
    );

    expectTypeOf(rows).toEqualTypeOf<
      { divided: number; truncated: number; byColumn: number | null }[]
    >();
    expect(rows).toEqual([
      { divided: 3.3333333333333335, truncated: 3, byColumn: 2.5 },
      { divided: 2.3333333333333335, truncated: 2, byColumn: null },
    ]);
  });

  it('divides a computed dividend as an integer with integerDivide', async () => {
    const rows = await db.runtime().query(
      db.sql.posts
        .select('truncated', (f, fns) => fns.integerDivide(fns.add(f.views, 1), 3))
        .orderBy('id')
        .build(),
    );

    expect(rows).toEqual([{ truncated: 3 }, { truncated: 2 }]);
  });

  it('filters on an operation in a where and sets a column from one in an update', async () => {
    await db.runtime().query(
      db.sql.posts
        .update((f, fns) => ({ views: fns.integerDivide(f.views, 3) }))
        .where((f, fns) => fns.gt(fns.add(f.views, 2), 10))
        .build(),
    );
    const rows = await db.runtime().query(db.sql.posts.select('id', 'views').orderBy('id').build());

    expect(rows).toEqual([
      { id: 1, views: 3 },
      { id: 2, views: 7 },
    ]);
  });
});
