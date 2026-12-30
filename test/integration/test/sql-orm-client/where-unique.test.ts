import { Collection } from '@internal/sql-orm-client';
import { createCollectionTables, createModelAccessor } from '@internal/sql-orm-client/test';
import type { Char } from '@internal/target-postgres/codec-types';
import { describe, expect, it } from 'vitest';
import { withReturningCapability } from './collection-fixtures';
import {
  contextFor,
  getTestContext,
  getTestContract,
  type IncludeStrategy,
  includeStrategies,
} from './helpers';
import {
  createReturningPostsCollection,
  createReturningUsersCollection,
  expectPerRelationStatements,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import {
  type PgIntegrationRuntime,
  seedPosts,
  seedRoles,
  seedUserRoles,
  seedUsers,
} from './runtime-helpers';

const ROLE_ADMIN = 'role-admin';
const ROLE_EDITOR = 'role-editor';

function createReturningUserRolesCollection(
  runtime: PgIntegrationRuntime,
  strategy: IncludeStrategy,
) {
  const context = contextFor(withReturningCapability(getTestContract()), strategy);
  return new Collection({ runtime, context }, 'UserRole', { namespaceId: 'public' });
}

async function seedTwoUsers(runtime: PgIntegrationRuntime): Promise<void> {
  await seedUsers(runtime, [
    { id: 1, name: 'Alice', email: 'alice@example.com' },
    { id: 2, name: 'Bob', email: 'bob@example.com' },
  ]);
}

async function seedUserRoleRows(runtime: PgIntegrationRuntime): Promise<void> {
  await seedTwoUsers(runtime);
  await seedRoles(runtime, [
    { id: ROLE_ADMIN, name: 'Admin' },
    { id: ROLE_EDITOR, name: 'Editor' },
  ]);
  await seedUserRoles(runtime, [
    { userId: 1, roleId: ROLE_ADMIN, level: 10 },
    { userId: 1, roleId: ROLE_EDITOR, level: 20 },
    { userId: 2, roleId: ROLE_ADMIN, level: 30 },
  ]);
}

function readUsers(runtime: PgIntegrationRuntime) {
  return runtime.query<{ id: number; name: string }>('select id, name from users order by id');
}

function readUserRoles(runtime: PgIntegrationRuntime) {
  return runtime.query<{ user_id: number; role_id: string; level: number }>(
    'select user_id, role_id, level from user_roles order by user_id, role_id',
  );
}

describe.each(includeStrategies)('integration/whereUnique (%s)', (strategy) => {
  it(
    'first() returns the row a primary key or a unique constraint names',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        await seedTwoUsers(runtime);

        const byId = await users.whereUnique({ id: 2 }).first();
        const byEmail = await users.whereUnique({ email: 'alice@example.com' }).first();

        expect(byId).toEqual({ id: 2, name: 'Bob', email: 'bob@example.com' });
        expect(byEmail).toEqual({ id: 1, name: 'Alice', email: 'alice@example.com' });
        expect(byId).toEqual(await users.where({ id: 2 }).first());
        expect(byEmail).toEqual(await users.where({ email: 'alice@example.com' }).first());
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'firstOrThrow() returns the row the key names and rejects, as after where(), when no row has the key',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);

        expect(await users.whereUnique({ id: 2 }).firstOrThrow()).toEqual({
          id: 2,
          name: 'Bob',
          email: 'bob@example.com',
        });
        expect(
          await userRoles.whereUnique({ userId: 1, roleId: ROLE_EDITOR }).firstOrThrow(),
        ).toEqual({ userId: 1, roleId: ROLE_EDITOR, level: 20 });
        expect(await users.whereUnique({ id: 1 }).where({ name: 'Alice' }).firstOrThrow()).toEqual({
          id: 1,
          name: 'Alice',
          email: 'alice@example.com',
        });

        const noRows = {
          code: 'RUNTIME.NO_ROWS',
          message: 'Expected at least one row, but none were returned',
        };
        await expect(users.where({ id: 999 }).firstOrThrow()).rejects.toMatchObject(noRows);
        await expect(users.whereUnique({ id: 999 }).firstOrThrow()).rejects.toMatchObject(noRows);
        await expect(
          users.whereUnique({ id: 1 }).where({ name: 'Bob' }).firstOrThrow(),
        ).rejects.toMatchObject(noRows);
        await expect(
          userRoles.whereUnique({ userId: 2, roleId: ROLE_EDITOR }).firstOrThrow(),
        ).rejects.toMatchObject(noRows);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst() changes and returns only the row the key names',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        await seedTwoUsers(runtime);

        const updated = await users.whereUnique({ id: 2 }).updateFirst({ name: 'Robert' });

        expect(updated).toEqual({ id: 2, name: 'Robert', email: 'bob@example.com' });
        expect(await readUsers(runtime)).toEqual([
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Robert' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'deleteFirst() removes and returns only the row the key names',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        await seedTwoUsers(runtime);

        const deleted = await users.whereUnique({ email: 'bob@example.com' }).deleteFirst();

        expect(deleted).toEqual({ id: 2, name: 'Bob', email: 'bob@example.com' });
        expect(await readUsers(runtime)).toEqual([{ id: 1, name: 'Alice' }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'first() returns the row a compound key names',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);

        const found = await userRoles.whereUnique({ userId: 1, roleId: ROLE_EDITOR }).first();

        expect(found).toEqual({ userId: 1, roleId: ROLE_EDITOR, level: 20 });
        expect(found).toEqual(await userRoles.where({ userId: 1, roleId: ROLE_EDITOR }).first());
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst() changes and returns only the row a compound key names',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);

        const updated = await userRoles
          .whereUnique({ userId: 1, roleId: ROLE_ADMIN })
          .updateFirst({ level: 99 });

        expect(updated).toEqual({ userId: 1, roleId: ROLE_ADMIN, level: 99 });
        expect(await readUserRoles(runtime)).toEqual([
          { user_id: 1, role_id: ROLE_ADMIN, level: 99 },
          { user_id: 1, role_id: ROLE_EDITOR, level: 20 },
          { user_id: 2, role_id: ROLE_ADMIN, level: 30 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'deleteFirst() removes and returns only the row a compound key names',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);

        const deleted = await userRoles
          .whereUnique({ userId: 2, roleId: ROLE_ADMIN })
          .deleteFirst();

        expect(deleted).toEqual({ userId: 2, roleId: ROLE_ADMIN, level: 30 });
        expect(await readUserRoles(runtime)).toEqual([
          { user_id: 1, role_id: ROLE_ADMIN, level: 10 },
          { user_id: 1, role_id: ROLE_EDITOR, level: 20 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a following where() that excludes the row gives null and writes nothing',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        await seedTwoUsers(runtime);
        const excluded = users.whereUnique({ id: 1 }).where({ name: 'Bob' });

        expect(await excluded.first()).toBeNull();
        expect(await excluded.updateFirst({ name: 'Changed' })).toBeNull();
        expect(await excluded.deleteFirst()).toBeNull();
        expect(await readUsers(runtime)).toEqual([
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Bob' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a following where() that keeps the row returns it',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        await seedTwoUsers(runtime);

        const found = await users.whereUnique({ id: 1 }).where({ name: 'Alice' }).first();

        expect(found).toEqual({ id: 1, name: 'Alice', email: 'alice@example.com' });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'first() with include() returns the row with its relation',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const posts = createReturningPostsCollection(runtime, strategy);
        await seedTwoUsers(runtime);
        await seedPosts(runtime, [
          { id: 10, title: 'First', userId: 1, views: 5 },
          { id: 11, title: 'Second', userId: 2, views: 7 },
        ]);

        runtime.resetExecutions();
        const found = await posts
          .whereUnique({ id: 11 })
          .select('id', 'title')
          .include('author', (author) => author.select('id', 'name'))
          .first();
        expectPerRelationStatements(runtime, strategy, 2);

        expect(found).toEqual({ id: 11, title: 'Second', author: { id: 2, name: 'Bob' } });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'first() with include() of a to-many relation returns the row with its related rows',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedTwoUsers(runtime);
        await seedPosts(runtime, [
          { id: 10, title: 'First', userId: 1, views: 5 },
          { id: 11, title: 'Second', userId: 1, views: 7 },
          { id: 12, title: 'Third', userId: 2, views: 9 },
        ]);

        runtime.resetExecutions();
        const found = await users
          .whereUnique({ email: 'alice@example.com' })
          .select('id', 'name')
          .include('posts', (posts) => posts.select('id', 'title').orderBy((p) => p.id.asc()))
          .first();
        expectPerRelationStatements(runtime, strategy, 2);

        expect(found).toEqual({
          id: 1,
          name: 'Alice',
          posts: [
            { id: 10, title: 'First' },
            { id: 11, title: 'Second' },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'deleteFirst() after a key whose value is undefined rejects and removes nothing',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);
        const noId = { id: undefined } as unknown as { id: number };
        const noRoleId = { userId: 1, roleId: undefined } as unknown as {
          userId: number;
          roleId: Char<36>;
        };
        const incompleteKey = { code: 'ORM.ARGUMENT_INVALID' };

        await expect(async () => users.whereUnique(noId).deleteFirst()).rejects.toMatchObject(
          incompleteKey,
        );
        await expect(async () =>
          userRoles.whereUnique(noRoleId).updateFirst({ level: 1 }),
        ).rejects.toMatchObject(incompleteKey);
        await expect(async () =>
          userRoles.whereUnique(noRoleId).deleteFirst(),
        ).rejects.toMatchObject(incompleteKey);

        expect(await readUsers(runtime)).toEqual([
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Bob' },
        ]);
        expect(await readUserRoles(runtime)).toEqual([
          { user_id: 1, role_id: ROLE_ADMIN, level: 10 },
          { user_id: 1, role_id: ROLE_EDITOR, level: 20 },
          { user_id: 2, role_id: ROLE_ADMIN, level: 30 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'deleteFirst() after a key whose value is a query expression rejects and removes nothing',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);
        const user = createModelAccessor(
          getTestContext(),
          'public',
          'User',
          createCollectionTables(getTestContext().contract, 'public', 'User'),
        );
        const userRole = createModelAccessor(
          getTestContext(),
          'public',
          'UserRole',
          createCollectionTables(getTestContext().contract, 'public', 'UserRole'),
        );
        const idIsId = { id: user.id } as unknown as { id: number };
        const roleIdIsRoleId = { userId: 1, roleId: userRole.roleId } as unknown as {
          userId: number;
          roleId: Char<36>;
        };
        const incompleteKey = { code: 'ORM.ARGUMENT_INVALID' };

        await expect(async () => users.whereUnique(idIsId).deleteFirst()).rejects.toMatchObject(
          incompleteKey,
        );
        await expect(async () =>
          userRoles.whereUnique(roleIdIsRoleId).updateFirst({ level: 1 }),
        ).rejects.toMatchObject(incompleteKey);
        await expect(async () =>
          userRoles.whereUnique(roleIdIsRoleId).deleteFirst(),
        ).rejects.toMatchObject(incompleteKey);

        expect(await readUsers(runtime)).toEqual([
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Bob' },
        ]);
        expect(await readUserRoles(runtime)).toEqual([
          { user_id: 1, role_id: ROLE_ADMIN, level: 10 },
          { user_id: 1, role_id: ROLE_EDITOR, level: 20 },
          { user_id: 2, role_id: ROLE_ADMIN, level: 30 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a key that matches no row gives null and writes nothing',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy).select(
          'id',
          'name',
          'email',
        );
        const userRoles = createReturningUserRolesCollection(runtime, strategy).select(
          'userId',
          'roleId',
          'level',
        );
        await seedUserRoleRows(runtime);
        const missingUser = users.whereUnique({ id: 999 });
        const missingUserRole = userRoles.whereUnique({ userId: 2, roleId: ROLE_EDITOR });

        expect(await missingUser.first()).toBeNull();
        expect(await missingUser.updateFirst({ name: 'Changed' })).toBeNull();
        expect(await missingUser.deleteFirst()).toBeNull();
        expect(await missingUserRole.first()).toBeNull();
        expect(await missingUserRole.updateFirst({ level: 1 })).toBeNull();
        expect(await missingUserRole.deleteFirst()).toBeNull();
        expect(await readUsers(runtime)).toEqual([
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Bob' },
        ]);
        expect(await readUserRoles(runtime)).toEqual([
          { user_id: 1, role_id: ROLE_ADMIN, level: 10 },
          { user_id: 1, role_id: ROLE_EDITOR, level: 20 },
          { user_id: 2, role_id: ROLE_ADMIN, level: 30 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
