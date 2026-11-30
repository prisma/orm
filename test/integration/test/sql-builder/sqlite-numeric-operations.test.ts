import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { sqliteRawCodecInferer } from '@internal/adapter-sqlite/adapter';
import { integerNumberColumn } from '@internal/adapter-sqlite/column-types';
import sqliteAdapter from '@internal/adapter-sqlite/runtime';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/execution';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { sql } from '@internal/sql-builder/runtime';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import { defineContract, field, model } from '@internal/sqlite/contract-builder';
import { SqliteRuntimeImpl } from '@internal/sqlite/runtime';
import sqliteTarget from '@internal/target-sqlite/runtime';
import { InternalError } from '@internal/utils/internal-error';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';

const Post = model('Post', {
  fields: {
    id: field.column(integerNumberColumn).id(),
    views: field.column(integerNumberColumn),
    bonus: field.column(integerNumberColumn).optional(),
  },
}).sql({ table: 'posts' });

const contract = defineContract({ models: { Post } });

describe('integration: SQLite numeric operations', { timeout: timeouts.databaseOperation }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'pn-sqlite-numeric-operations-'));
  const stack = createSqlExecutionStack({
    target: sqliteTarget,
    adapter: sqliteAdapter,
    driver: sqliteDriver,
  });
  const context = createExecutionContext({ contract, stack });
  const posts = sql({ context, rawCodecInferer: sqliteRawCodecInferer })[UNBOUND_NAMESPACE_ID]
    .posts;
  let runtime: SqliteRuntimeImpl;

  beforeAll(async () => {
    const path = join(directory, 'test.db');
    const database = new DatabaseSync(path);
    database.exec(`
      create table posts (id integer primary key, views integer not null, bonus integer);
      insert into posts values (1, 10, 4), (2, 7, null);
    `);
    database.close();

    const instance = instantiateExecutionStack(stack);
    if (instance.adapter === undefined || instance.driver === undefined) {
      throw new InternalError('SQLite execution stack is missing its adapter or driver');
    }
    await instance.driver.connect({ kind: 'path', path });
    runtime = new SqliteRuntimeImpl({
      context,
      adapter: instance.adapter,
      driver: instance.driver,
      closeRefusal: undefined,
    });
  });

  afterAll(async () => {
    await runtime.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('computes the four operations, nested calls and a nullable side in a select', async () => {
    const rows = await runtime.query(
      posts
        .select('id')
        .select((f, fns) => ({
          added: fns.add(f.views, f.bonus),
          subtracted: fns.subtract(f.views, 3),
          multiplied: fns.multiply(f.views, 2),
          divided: fns.divide(f.views, f.bonus),
          restored: fns.divide(fns.multiply(f.views, 2), 2),
          nested: fns.multiply(fns.add(f.views, 1), 2),
          grouped: fns.subtract(f.views, fns.subtract(f.views, 1)),
        }))
        .orderBy('id')
        .build(),
    );

    expectTypeOf(rows).toEqualTypeOf<
      {
        id: number;
        added: number | null;
        subtracted: number;
        multiplied: number;
        divided: number | null;
        restored: number;
        nested: number;
        grouped: number;
      }[]
    >();
    expect(rows).toEqual([
      {
        id: 1,
        added: 14,
        subtracted: 7,
        multiplied: 20,
        divided: 2,
        restored: 10,
        nested: 22,
        grouped: 1,
      },
      {
        id: 2,
        added: null,
        subtracted: 4,
        multiplied: 14,
        divided: null,
        restored: 7,
        nested: 16,
        grouped: 1,
      },
    ]);
  });

  it('filters on an operation in a where and sets a column from one in an update', async () => {
    await runtime.query(
      posts
        .update((f, fns) => ({ views: fns.multiply(f.views, 3) }))
        .where((f, fns) => fns.gt(fns.add(f.views, 0), 8))
        .build(),
    );
    const rows = await runtime.query(posts.select('id', 'views').orderBy('id').build());

    expect(rows).toEqual([
      { id: 1, views: 30 },
      { id: 2, views: 7 },
    ]);
  });
});
