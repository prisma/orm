import { Collection } from '@internal/sql-orm-client';
import { describe, expect, it } from 'vitest';
import { getPolyTestContext } from './helpers';
import { timeouts, withCollectionRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const polyContext = getPolyTestContext();

function regularsOf(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context: polyContext }, 'User', {
    namespaceId: 'public',
  })
    .variant('regular')
    .select('id', 'name', 'kind');
}

async function withUsers(fn: (runtime: PgIntegrationRuntime) => Promise<void>): Promise<void> {
  await withCollectionRuntime(async (runtime) => {
    await runtime.query('drop table if exists users');
    await runtime.query(`
      create table users (
        id integer primary key,
        name text not null,
        email text not null,
        kind text not null,
        role text,
        plan text,
        account_id integer
      )
    `);
    await runtime.query(
      "insert into users (id, name, email, kind, role) values (1, 'Ada', 'ada@example.com', 'admin', 'owner')",
    );
    await fn(runtime);
  }, polyContext.contract);
}

describe('integration/polymorphism-variant-upsert', () => {
  it(
    'upsert on a variant is refused when a row of another variant holds its key, and leaves that row unchanged',
    async () => {
      await withUsers(async (runtime) => {
        await expect(
          regularsOf(runtime).upsert({
            create: { id: 1, name: 'Bob', email: 'bob@example.com', plan: 'free' },
            update: { name: 'Bob' },
            conflictOn: ['id'],
          }),
        ).rejects.toMatchObject({
          code: 'ORM.VARIANT_KEY_CONFLICT',
          meta: { method: 'upsert()', model: 'User', variant: 'regular' },
        });
        expect(await runtime.query('select id, name, kind, role, plan from users')).toEqual([
          { id: 1, name: 'Ada', kind: 'admin', role: 'owner', plan: null },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert on a variant with where() is refused the same way when a row of another variant holds its key',
    async () => {
      await withUsers(async (runtime) => {
        await expect(
          regularsOf(runtime)
            .where((user) => user.name.eq('Ada'))
            .upsert({
              create: { id: 1, name: 'Ada', email: 'ada@example.com', plan: 'free' },
              update: { email: 'ada@example.org' },
              conflictOn: ['id'],
            }),
        ).rejects.toMatchObject({
          code: 'ORM.VARIANT_KEY_CONFLICT',
          meta: { method: 'upsert()', model: 'User', variant: 'regular' },
        });
        expect(await runtime.query('select id, email, kind from users')).toEqual([
          { id: 1, email: 'ada@example.com', kind: 'admin' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert on a variant creates the row when no row holds the key, and updates a row of the variant that does',
    async () => {
      await withUsers(async (runtime) => {
        const upsert = (name: string) =>
          regularsOf(runtime).upsert({
            create: { id: 2, name, email: 'bob@example.com', plan: 'free' },
            update: { name },
            conflictOn: ['id'],
          });

        expect({
          created: await upsert('Bob'),
          updated: await upsert('Robert'),
          stored: await runtime.query('select id, name, kind, plan from users where id = 2'),
        }).toEqual({
          created: { id: 2, name: 'Bob', kind: 'regular' },
          updated: { id: 2, name: 'Robert', kind: 'regular' },
          stored: [{ id: 2, name: 'Robert', kind: 'regular', plan: 'free' }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
