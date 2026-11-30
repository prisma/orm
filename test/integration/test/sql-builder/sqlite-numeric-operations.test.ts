import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn } from '@internal/adapter-sqlite/column-types';
import { defineContract, field, model } from '@internal/sqlite/contract-builder';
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
  const db = sqlite({ contract: defineContract({ models: { Post } }), path, verifyMarker: false });

  afterAll(async () => {
    await db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('computes the four operations, a nested call and a nullable side in a select', async () => {
    const rows = await db.runtime().query(
      db.sql.posts
        .select((f, fns) => ({
          added: fns.add(f.views, f.bonus),
          subtracted: fns.subtract(f.views, 3),
          multiplied: fns.multiply(f.views, 2),
          divided: fns.divide(f.views, f.bonus),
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
        divided: number | null;
        nested: number;
      }[]
    >();
    expect(rows).toEqual([
      { added: 14, subtracted: 7, multiplied: 20, divided: 2, nested: 22 },
      { added: null, subtracted: 4, multiplied: 14, divided: null, nested: 16 },
    ]);
  });

  it('filters on an operation in a where and sets a column from one in an update', async () => {
    await db.runtime().query(
      db.sql.posts
        .update((f, fns) => ({ views: fns.multiply(f.views, 3) }))
        .where((f, fns) => fns.gt(fns.add(f.views, 2), 10))
        .build(),
    );
    const rows = await db.runtime().query(db.sql.posts.select('id', 'views').orderBy('id').build());

    expect(rows).toEqual([
      { id: 1, views: 30 },
      { id: 2, views: 7 },
    ]);
  });
});
