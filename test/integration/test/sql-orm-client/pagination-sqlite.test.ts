// SQLite sorts nulls first in ascending order, PostgreSQL last, so a cursor on a nullable column would lose the rows with a value here and the rows without one there.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import sqliteAdapter from '@internal/adapter-sqlite/runtime';
import { soleDomainNamespaceId } from '@internal/contract/types';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import {
  defineContract,
  field,
  model,
  sqlite3_38,
  sqliteDriver as sqliteDriverCapabilities,
} from '@internal/sqlite/contract-builder';
import { SqliteRuntimeImpl } from '@internal/sqlite/runtime';
import sqliteTarget from '@internal/target-sqlite/runtime';
import { InvariantError } from '@internal/utils/invariant-error';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';

const contract = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriverCapabilities],
  models: {
    User: model('User', {
      fields: {
        id: field.column(integerNumberColumn).id(),
        name: field.column(textColumn).optional(),
      },
    }).sql({ table: 'users' }),
  },
});

async function withUsers(
  fn: (users: Collection<typeof contract, 'User'>) => Promise<void>,
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'orm-pagination-'));
  const path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(`
    create table users (id integer primary key, name text);
    insert into users values (1, 'Ann'), (2, null), (3, 'Cid'), (4, null), (5, 'Eve');
  `);
  database.close();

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
  const runtime = new SqliteRuntimeImpl({ context, adapter, driver, closeRefusal: undefined });
  try {
    await fn(
      new Collection({ runtime, context }, 'User', {
        namespaceId: soleDomainNamespaceId(contract.domain),
      }),
    );
  } finally {
    await runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('integration/pagination on SQLite', () => {
  it(
    'cursor() refuses an order on a nullable column instead of skipping rows',
    async () => {
      await withUsers(async (collection) => {
        const users = collection
          .select('id', 'name')
          .orderBy([(user) => user.name.asc(), (user) => user.id.asc()]);
        expect(await users.all()).toEqual([
          { id: 2, name: null },
          { id: 4, name: null },
          { id: 1, name: 'Ann' },
          { id: 3, name: 'Cid' },
          { id: 5, name: 'Eve' },
        ]);

        for (const name of [null, 'Ann']) {
          await expect((async () => users.cursor({ name, id: 4 }).all())()).rejects.toMatchObject({
            code: 'ORM.ARGUMENT_INVALID',
            meta: { method: 'cursor', position: 1, problem: 'nullable-order-column' },
          });
        }

        const named = users.where((user) => user.name.isNotNull()).limit(2);
        expect(await named.all()).toEqual([
          { id: 1, name: 'Ann' },
          { id: 3, name: 'Cid' },
        ]);
        expect(await named.cursor({ name: 'Cid', id: 3 }).all()).toEqual([{ id: 5, name: 'Eve' }]);
      });
    },
    timeouts.databaseOperation,
  );
});
