import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/runtime';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { autoincrement } from '@internal/sql-contract-ts/contract-builder';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { withReturningCapability } from './collection-fixtures';
import {
  deserializeTestContract,
  getTestContext,
  getTestContract,
  printTestContract,
} from './helpers';
import {
  createReturningTagsCollection,
  createReturningUsersCollection,
  timeouts,
  withCollectionRuntime,
  withPushedContractRuntime,
} from './integration-helpers';
import { type PgIntegrationRuntime, seedUsers } from './runtime-helpers';

const Device = model('Device', {
  fields: {
    id: field.column(int4Column).default(autoincrement()).id(),
    serial: field.column(textColumn).optional().unique(),
    site: field.column(textColumn).default('main'),
    slot: field.column(int4Column).optional(),
    checkins: field.column(int4Column).default(0),
  },
})
  .attributes(({ fields, constraints }) => ({
    uniques: [constraints.unique([fields.site, fields.slot])],
  }))
  .sql({ table: 'devices' });
const deviceContract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: { Device },
});
const deviceContext = createExecutionContext({
  contract: deviceContract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

function devicesOn(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context: deviceContext }, 'Device', { namespaceId: 'public' });
}

describe('integration/upsert', () => {
  it(
    'upsert() uses primary key conflict fallback and returns updated row',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);

        const upserted = await users.upsert({
          create: { id: 1, name: 'Alice', email: 'alice@example.com', invitedById: null },
          update: { name: 'Alice Updated' },
        });

        expect(upserted).toEqual({
          id: 1,
          name: 'Alice Updated',
          email: 'alice@example.com',
          invitedById: null,
          address: null,
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() supports explicit non-primary-key conflict criteria',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        await runtime.query('create unique index users_email_key on users (email)');
        await seedUsers(runtime, [{ id: 2, name: 'Bob', email: 'bob@example.com' }]);

        const upserted = await users.upsert({
          create: { id: 3, name: 'Bob Create', email: 'bob@example.com', invitedById: null },
          update: { name: 'Bob Updated' },
          conflictOn: ['email'],
        });

        expect(upserted).toEqual({
          id: 2,
          name: 'Bob Updated',
          email: 'bob@example.com',
          invitedById: null,
          address: null,
        });
        expect(await users.first({ email: 'bob@example.com' })).toEqual({
          id: 2,
          name: 'Bob Updated',
          email: 'bob@example.com',
          invitedById: null,
          address: null,
        });
        expect(await users.first({ id: 3 })).toBeNull();
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() rejects when no conflict columns can be resolved',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const raw = JSON.parse(
          JSON.stringify(printTestContract(withReturningCapability(getTestContract()))),
        ) as Record<string, unknown>;
        const usersTable = (
          raw['storage'] as {
            namespaces: { public: { entries: { table: { users: Record<string, unknown> } } } };
          }
        ).namespaces.public.entries.table.users;
        delete usersTable['primaryKey'];
        const contract = deserializeTestContract(raw);
        const context = { ...getTestContext(), contract };
        const users = new Collection({ runtime, context }, 'User', { namespaceId: 'public' });

        await expect(
          users.upsert({
            create: { id: 4, name: 'NoPK', email: 'nopk@example.com', invitedById: null },
            update: { name: 'NoPK Updated' },
          }),
        ).rejects.toThrow(/requires conflict columns/);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() generates execution defaults for the create branch',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const tags = createReturningTagsCollection(runtime);

        const created = await tags.upsert({
          create: { name: 'typescript' },
          update: { name: 'typescript' },
          conflictOn: ['name'],
        });

        expect(created.id).toEqual(expect.any(String));
        expect(created.id.length).toBeGreaterThan(0);
        expect(created.name).toBe('typescript');

        const updated = await tags.upsert({
          create: { name: 'typescript' },
          update: { name: 'typescript-updated' },
          conflictOn: ['name'],
        });

        expect(updated.id).toBe(created.id);
        expect(updated.name).toBe('typescript-updated');
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() with an empty update creates a missing row and returns an existing row unchanged',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime).select('id', 'name', 'email');
        const alice = { id: 1, name: 'Alice', email: 'alice@example.com' };

        const inserted = await users.upsert({
          create: { ...alice, invitedById: null },
          update: {},
        });

        expect(inserted).toEqual(alice);

        const existing = await users.upsert({
          create: { id: 1, name: 'Ignored', email: 'ignored@example.com', invitedById: null },
          update: {},
        });

        expect(existing).toEqual(alice);
        expect(await users.all()).toEqual([alice]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() refuses a create that gives no value for a conflict column, before any statement',
    async () => {
      await withPushedContractRuntime(deviceContract, async (runtime) => {
        const devices = devicesOn(runtime);
        const update = { checkins: 99 };
        const refusal = (columns: readonly string[]) => ({
          code: 'ORM.ARGUMENT_INVALID',
          meta: { problem: 'row-cannot-conflict', conflictKeys: [columns] },
        });

        runtime.resetExecutions();
        await expect(
          devices.upsert({ create: { serial: null }, update, conflictOn: ['serial'] }),
        ).rejects.toMatchObject(refusal(['serial']));
        await expect(
          devices.upsert({ create: { checkins: 1 }, update, conflictOn: ['serial'] }),
        ).rejects.toMatchObject(refusal(['serial']));
        await expect(
          devices.upsert({
            create: { site: 'main', slot: null },
            update,
            conflictOn: ['site', 'slot'],
          }),
        ).rejects.toMatchObject(refusal(['site', 'slot']));
        await expect(devices.upsert({ create: { serial: 'a' }, update })).rejects.toMatchObject(
          refusal(['id']),
        );

        expect(runtime.executions).toHaveLength(0);
        expect(await runtime.query('select id from devices')).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() updates the existing row when create leaves a conflict column to its literal default',
    async () => {
      await withPushedContractRuntime(deviceContract, async (runtime) => {
        const devices = devicesOn(runtime).select('site', 'slot', 'checkins');
        const upsert = () =>
          devices.upsert({
            create: { slot: 1, checkins: 1 },
            update: { checkins: 99 },
            conflictOn: ['site', 'slot'],
          });

        expect(await upsert()).toEqual({ site: 'main', slot: 1, checkins: 1 });
        expect(await upsert()).toEqual({ site: 'main', slot: 1, checkins: 99 });
        expect(await runtime.query('select site, slot, checkins from devices')).toEqual([
          { site: 'main', slot: 1, checkins: 99 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
