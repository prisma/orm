import postgresAdapter from '@internal/adapter-postgres/runtime';
// Integration coverage for M:N nested writes through the junction table.
//
// Two M:N relations on User are exercised:
//
//   User.tags  — pure junction (user_tags: user_id, tag_id).
//                connect / disconnect / create are all supported.
//
//   User.roles — required-payload junction (user_roles: user_id, role_id,
//                level NOT NULL). connect and create both throw a runtime guard
//                error; only disconnect is allowed.
//
// Standard:
//   1. Whole-row toEqual on the readback (via include('tags') / include('roles')).
//   2. Explicit .select() used in most tests.
//   3. At least one implicit/default-selection readback.

import pgvectorRuntime from '@internal/extension-pgvector/runtime';
import { Collection, or } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import {
  getExecutionDefaultedTagsContract,
  includeStrategies,
  withIncludeStrategy,
} from './helpers';
import {
  createReturningUsersCollection,
  expectPerRelationStatements,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import { seedRoles, seedTags, seedUserRoles, seedUsers, seedUserTags } from './runtime-helpers';

const TAG_RUST = 'tag-rust';
const TAG_TS = 'tag-typescript';
const TAG_GO = 'tag-go';
const ROLE_ADMIN = 'role-admin';
const ROLE_EDITOR = 'role-editor';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe.each(includeStrategies)('integration/mn-nested-write (%s)', (strategy) => {
  // ===========================================================================
  // connect — create() parent flow
  // ===========================================================================

  it(
    'create(): connect links an existing tag via junction; include("tags") readback reflects the link (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);

        runtime.resetExecutions();
        const created = await users
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .create({
            id: 1,
            name: 'Alice',
            email: 'alice@example.com',
            tags: (t) => t.connect({ id: TAG_RUST }),
          });
        expectPerRelationStatements(runtime, strategy, 4);

        expect(created).toEqual({
          id: 1,
          name: 'Alice',
          tags: [{ id: TAG_RUST, name: 'Rust' }],
        });

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([{ user_id: 1, tag_id: TAG_RUST }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'create(): connect links multiple existing tags; include("tags") readback contains all (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedTags(runtime, [
          { id: TAG_RUST, name: 'Rust' },
          { id: TAG_TS, name: 'TypeScript' },
        ]);

        runtime.resetExecutions();
        const created = await users
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name').orderBy((t) => t.name.asc()))
          .create({
            id: 2,
            name: 'Bob',
            email: 'bob@example.com',
            tags: (t) => t.connect([{ id: TAG_RUST }, { id: TAG_TS }]),
          });
        expectPerRelationStatements(runtime, strategy, 6);

        expect(created).toEqual({
          id: 2,
          name: 'Bob',
          tags: [
            { id: TAG_RUST, name: 'Rust' },
            { id: TAG_TS, name: 'TypeScript' },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ===========================================================================
  // connect — updateFirst() parent flow
  // ===========================================================================

  it(
    'updateFirst(): connect links an existing tag to an existing user; include("tags") readback reflects the link (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .updateFirst({
            tags: (t) => t.connect({ id: TAG_RUST }),
          });
        expectPerRelationStatements(runtime, strategy, 5);

        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          tags: [{ id: TAG_RUST, name: 'Rust' }],
        });

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([{ user_id: 1, tag_id: TAG_RUST }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): connect to an already-linked tag keeps the one junction link',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);
        await seedUserTags(runtime, [{ userId: 1, tagId: TAG_RUST }]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .updateFirst({
            tags: (t) => t.connect({ id: TAG_RUST }),
          });
        expectPerRelationStatements(runtime, strategy, 5);

        expect(updated).toEqual({ id: 1, name: 'Alice', tags: [{ id: TAG_RUST, name: 'Rust' }] });

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([{ user_id: 1, tag_id: TAG_RUST }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'create(): connect to a missing tag rejects and leaves no partial parent or junction write',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await expect(
          users.create({
            id: 1,
            name: 'Alice',
            email: 'alice@example.com',
            tags: (t) => t.connect({ id: TAG_RUST }),
          }),
        ).rejects.toThrow(/did not find a matching row/);

        const userRows = await runtime.query<{ id: number }>('select id from users');
        expect(userRows).toEqual([]);

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'create(): parent insert failure after a successful connect preflight leaves no junction rows',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);

        await expect(
          users.create({
            // Duplicate primary key: the connect preflight resolves the tag
            // successfully, then the parent INSERT fails on the users pkey.
            id: 1,
            name: 'Alpha',
            email: 'alpha@example.com',
            tags: (t) => t.connect({ id: TAG_RUST }),
          }),
        ).rejects.toThrow(/duplicate key|unique constraint/i);

        const userRows = await runtime.query<{ id: number; name: string }>(
          'select id, name from users',
        );
        expect(userRows).toEqual([{ id: 1, name: 'Alice' }]);

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'create(): nested tag create failing after the parent insert rolls back the parent and junction',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        // Seed the tag so the nested target INSERT collides on the tags pkey.
        // Unlike the connect-preflight cases, this failure happens *after* the
        // parent user is inserted (the target INSERT runs in the apply phase that
        // follows the parent insert), so it exercises transactional rollback of
        // an already-written parent row — not just preflight rejection.
        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);

        await expect(
          users.create({
            id: 2,
            name: 'Bob',
            email: 'bob@example.com',
            tags: (t) => t.create([{ id: TAG_RUST, name: 'Rust (duplicate)' }]),
          }),
        ).rejects.toThrow(/duplicate key|unique constraint/i);

        const userRows = await runtime.query<{ id: number }>('select id from users');
        expect(userRows).toEqual([]);

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ===========================================================================
  // disconnect — updateFirst() parent flow (only supported path)
  // ===========================================================================

  it(
    'updateFirst(): disconnect removes the junction link; include("tags") readback no longer contains the tag (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedTags(runtime, [
          { id: TAG_RUST, name: 'Rust' },
          { id: TAG_TS, name: 'TypeScript' },
        ]);
        await seedUserTags(runtime, [
          { userId: 1, tagId: TAG_RUST },
          { userId: 1, tagId: TAG_TS },
        ]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .updateFirst({
            tags: (t) => t.disconnect([{ id: TAG_RUST }]),
          });
        expectPerRelationStatements(runtime, strategy, 5);

        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          tags: [{ id: TAG_TS, name: 'TypeScript' }],
        });

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags order by tag_id',
        );
        expect(junctionRows).toEqual([{ user_id: 1, tag_id: TAG_TS }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): disconnect all tags leaves an empty junction; include("tags") returns [] (implicit selection)',
    async () => {
      // Standard requirement: at least one test without .select() on the
      // parent so the full default row shape is asserted.
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);
        await seedUserTags(runtime, [{ userId: 1, tagId: TAG_RUST }]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .include('tags', (tags) => tags.orderBy((t) => t.name.asc()))
          .updateFirst({
            tags: (t) => t.disconnect([{ id: TAG_RUST }]),
          });
        expectPerRelationStatements(runtime, strategy, 5);

        // Full User shape + tags: [] (junction row deleted, no .select() on parent).
        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          email: 'alice@example.com',
          invitedById: null,
          address: null,
          tags: [],
        });

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): disconnect from a missing tag rejects and preserves existing junction links',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedTags(runtime, [{ id: TAG_TS, name: 'TypeScript' }]);
        await seedUserTags(runtime, [{ userId: 1, tagId: TAG_TS }]);

        await expect(
          users
            .where({ id: 1 })
            .select('id', 'name')
            .include('tags', (tags) => tags.select('id', 'name'))
            .updateFirst({
              tags: (t) => t.disconnect([{ id: TAG_RUST }]),
            }),
        ).rejects.toThrow(/did not find a matching row/);

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([{ user_id: 1, tag_id: TAG_TS }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ===========================================================================
  // nested create — pure junction (User.tags, no required payload columns)
  // ===========================================================================

  it(
    'create(): nested create inserts the Tag row and the junction link; include("tags") readback reflects both (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        runtime.resetExecutions();
        const created = await users
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .create({
            id: 1,
            name: 'Alice',
            email: 'alice@example.com',
            tags: (t) => t.create([{ id: TAG_RUST, name: 'Rust' }]),
          });
        expectPerRelationStatements(runtime, strategy, 4);

        expect(created).toEqual({
          id: 1,
          name: 'Alice',
          tags: [{ id: TAG_RUST, name: 'Rust' }],
        });

        const tagRows = await runtime.query<{ id: string; name: string }>(
          'select id, name from tags',
        );
        expect(tagRows).toEqual([{ id: TAG_RUST, name: 'Rust' }]);

        const junctionRows = await runtime.query<{ user_id: number; tag_id: string }>(
          'select user_id, tag_id from user_tags',
        );
        expect(junctionRows).toEqual([{ user_id: 1, tag_id: TAG_RUST }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): nested create inserts Tag rows and junction links; include("tags") readback reflects all (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name').orderBy((t) => t.name.asc()))
          .updateFirst({
            tags: (t) =>
              t.create([
                { id: TAG_RUST, name: 'Rust' },
                { id: TAG_TS, name: 'TypeScript' },
              ]),
          });
        expectPerRelationStatements(runtime, strategy, 7);

        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          tags: [
            { id: TAG_RUST, name: 'Rust' },
            { id: TAG_TS, name: 'TypeScript' },
          ],
        });

        const tagRows = await runtime.query<{ id: string }>('select id from tags order by id');
        expect(tagRows).toEqual([{ id: TAG_RUST }, { id: TAG_TS }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ===========================================================================
  // Runtime disable: nested create on required-payload junction (User.roles)
  // ===========================================================================

  it(
    'create(): nested create on User.roles throws because the junction has a required payload column (level)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await expect(
          users.create({
            id: 1,
            name: 'Alice',
            email: 'alice@example.com',
            // The type gate forbids `create` on a required-payload junction at
            // compile time; cast the arg to bypass it and exercise the runtime
            // guard (defense-in-depth) against a real database.
            roles: (r) => r.create([{ id: ROLE_ADMIN, name: 'Admin' }] as never),
          }),
        ).rejects.toThrow(/required column.*`level`/);

        const userRows = await runtime.query<{ id: number }>('select id from users');
        expect(userRows).toEqual([]);

        const roleRows = await runtime.query<{ id: string }>('select id from roles');
        expect(roleRows).toEqual([]);

        const junctionRows = await runtime.query<{ user_id: number; role_id: string }>(
          'select user_id, role_id from user_roles',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): connect on User.roles rejects before the scalar update persists',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedRoles(runtime, [{ id: ROLE_ADMIN, name: 'Admin' }]);

        await expect(
          users.where({ id: 1 }).updateFirst({
            name: 'Alice Updated',
            // The type gate forbids `connect` on a required-payload junction at
            // compile time; cast the arg to bypass it and exercise the runtime
            // guard's preflight ordering (the junction rejection must land
            // before the scalar UPDATE).
            roles: (r) => r.connect({ id: ROLE_ADMIN } as never),
          }),
        ).rejects.toThrow(/required column.*`level`/);

        const userRows = await runtime.query<{ id: number; name: string }>(
          'select id, name from users',
        );
        expect(userRows).toEqual([{ id: 1, name: 'Alice' }]);

        const junctionRows = await runtime.query<{ user_id: number; role_id: string }>(
          'select user_id, role_id from user_roles',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ===========================================================================
  // connect/disconnect on required-payload junction (User.roles) — must succeed
  // ===========================================================================

  it(
    'create(): connect on User.roles throws because the junction has a required payload column (level)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedRoles(runtime, [{ id: ROLE_ADMIN, name: 'Admin' }]);

        await expect(
          users.create({
            id: 1,
            name: 'Alice',
            email: 'alice@example.com',
            // The type gate forbids `connect` on a required-payload junction at
            // compile time; cast the arg to bypass it and exercise the runtime
            // guard (defense-in-depth).
            roles: (r) => r.connect({ id: ROLE_ADMIN } as never),
          }),
        ).rejects.toThrow(/required column.*`level`/);

        const userRows = await runtime.query<{ id: number }>('select id from users');
        expect(userRows).toEqual([]);

        const roleRows = await runtime.query<{ id: string; name: string }>(
          'select id, name from roles',
        );
        expect(roleRows).toEqual([{ id: ROLE_ADMIN, name: 'Admin' }]);

        const junctionRows = await runtime.query<{ user_id: number; role_id: string }>(
          'select user_id, role_id from user_roles',
        );
        expect(junctionRows).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ===========================================================================
  // Execution-defaulted junction payload column — connect must apply defaults
  // ===========================================================================

  it(
    'create(): connect applies an execution-time onCreate default to a junction payload column',
    async () => {
      // Emitted fixture: `user_tags.created_at` is NOT NULL with an execution-time
      // onCreate default and no storage/DB default, so if the junction INSERT
      // fails to apply the execution default the test dies with a NOT NULL
      // violation rather than silently passing via a database default.
      const contract = getExecutionDefaultedTagsContract();

      await withCollectionRuntime(async (runtime) => {
        // The defaults applier closes over the contract the context was
        // created from, so build the context from the same emitted contract.
        const context = createExecutionContext({
          contract: withIncludeStrategy(contract, strategy),
          stack: createSqlExecutionStack({
            target: postgresTarget,
            adapter: postgresAdapter,
            extensions: [pgvectorRuntime],
          }),
        });
        const users = new Collection({ runtime, context }, 'User', { namespaceId: 'public' });

        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);

        runtime.resetExecutions();
        const created = await users
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .create({
            id: 1,
            name: 'Alice',
            email: 'alice@example.com',
            tags: (t) => t.connect({ id: TAG_RUST }),
          });
        expectPerRelationStatements(runtime, strategy, 4);

        expect(created).toEqual({
          id: 1,
          name: 'Alice',
          tags: [{ id: TAG_RUST, name: 'Rust' }],
        });

        const junctionRows = await runtime.query<{
          user_id: number;
          tag_id: string;
          created_at: string;
        }>('select user_id, tag_id, created_at from user_tags');
        expect(junctionRows).toEqual([
          {
            user_id: 1,
            tag_id: TAG_RUST,
            created_at: expect.stringMatching(UUID_PATTERN),
          },
        ]);
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): disconnect on User.roles deletes the junction link; include("roles") readback is empty (explicit select)',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedRoles(runtime, [
          { id: ROLE_ADMIN, name: 'Admin' },
          { id: ROLE_EDITOR, name: 'Editor' },
        ]);
        await seedUserRoles(runtime, [
          { userId: 1, roleId: ROLE_ADMIN, level: 5 },
          { userId: 1, roleId: ROLE_EDITOR, level: 3 },
        ]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('roles', (roles) => roles.select('id', 'name'))
          .updateFirst({
            roles: (r) => r.disconnect([{ id: ROLE_ADMIN }]),
          });
        expectPerRelationStatements(runtime, strategy, 5);

        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          roles: [{ id: ROLE_EDITOR, name: 'Editor' }],
        });

        const junctionRows = await runtime.query<{ user_id: number; role_id: string }>(
          'select user_id, role_id from user_roles',
        );
        expect(junctionRows).toEqual([{ user_id: 1, role_id: ROLE_EDITOR }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'create(): connect with two criteria that find the same tag links it once',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedTags(runtime, [{ id: TAG_RUST, name: 'Rust' }]);

        runtime.resetExecutions();
        const created = await users
          .select('id')
          .include('tags', (tags) => tags.select('id', 'name'))
          .create({
            id: 1,
            name: 'Ada',
            email: 'ada@example.com',
            tags: (tags) => tags.connect([{ id: TAG_RUST }, { name: 'Rust' }]),
          });
        expectPerRelationStatements(runtime, strategy, 6);

        expect(created).toEqual({ id: 1, tags: [{ id: TAG_RUST, name: 'Rust' }] });
        expect(await runtime.query('select user_id, tag_id from user_tags')).toEqual([
          { user_id: 1, tag_id: TAG_RUST },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  async function seedTwoUsersWithTags(runtime: Parameters<typeof seedUsers>[0]) {
    await seedUsers(runtime, [
      { id: 1, name: 'Alice', email: 'alice@example.com' },
      { id: 2, name: 'Bob', email: 'bob@example.com' },
    ]);
    await seedTags(runtime, [
      { id: TAG_RUST, name: 'Rust' },
      { id: TAG_TS, name: 'TypeScript' },
      { id: TAG_GO, name: 'Go' },
    ]);
    await seedUserTags(runtime, [
      { userId: 1, tagId: TAG_RUST },
      { userId: 1, tagId: TAG_TS },
      { userId: 2, tagId: TAG_GO },
    ]);
  }

  function tagRows(runtime: Parameters<typeof seedUsers>[0]) {
    return runtime.query<{ id: string; name: string }>('select id, name from tags order by id');
  }

  function userTagRows(runtime: Parameters<typeof seedUsers>[0]) {
    return runtime.query<{ user_id: number; tag_id: string }>(
      'select user_id, tag_id from user_tags order by user_id, tag_id',
    );
  }

  function addTagForeignKey(runtime: Parameters<typeof seedUsers>[0], action: string) {
    return runtime.query(
      `alter table user_tags add constraint user_tags_tag_id_fkey foreign key (tag_id) references tags (id) on delete ${action}`,
    );
  }

  const allSeededTags = [
    { id: TAG_GO, name: 'Go' },
    { id: TAG_RUST, name: 'Rust' },
    { id: TAG_TS, name: 'TypeScript' },
  ];

  const allSeededUserTags = [
    { user_id: 1, tag_id: TAG_RUST },
    { user_id: 1, tag_id: TAG_TS },
    { user_id: 2, tag_id: TAG_GO },
  ];

  it(
    'updateFirst(): where().updateAll() changes a matching linked tag and leaves a matching tag linked only to another user unchanged',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedTwoUsersWithTags(runtime);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name').orderBy((t) => t.id.asc()))
          .updateFirst({
            tags: (t) =>
              t
                .where((tag) => or(tag.name.eq('Rust'), tag.name.eq('Go')))
                .updateAll({ name: 'Changed' }),
          });
        expectPerRelationStatements(runtime, strategy, 4);

        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          tags: [
            { id: TAG_RUST, name: 'Changed' },
            { id: TAG_TS, name: 'TypeScript' },
          ],
        });
        expect(await tagRows(runtime)).toEqual([
          { id: TAG_GO, name: 'Go' },
          { id: TAG_RUST, name: 'Changed' },
          { id: TAG_TS, name: 'TypeScript' },
        ]);
        expect(await userTagRows(runtime)).toEqual(allSeededUserTags);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): where().deleteAll() with cascading junction keys deletes a matching linked tag and its junction rows, leaving a matching tag linked only to another user',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedTwoUsersWithTags(runtime);
        await addTagForeignKey(runtime, 'cascade');

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name'))
          .updateFirst({
            tags: (t) => t.where((tag) => or(tag.name.eq('Rust'), tag.name.eq('Go'))).deleteAll(),
          });
        expectPerRelationStatements(runtime, strategy, 4);

        expect(updated).toEqual({
          id: 1,
          name: 'Alice',
          tags: [{ id: TAG_TS, name: 'TypeScript' }],
        });
        expect(await tagRows(runtime)).toEqual([
          { id: TAG_GO, name: 'Go' },
          { id: TAG_TS, name: 'TypeScript' },
        ]);
        expect(await userTagRows(runtime)).toEqual([
          { user_id: 1, tag_id: TAG_TS },
          { user_id: 2, tag_id: TAG_GO },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): deleteAll() with junction keys that do not cascade surfaces the database error and rolls back the whole update',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedTwoUsersWithTags(runtime);
        await addTagForeignKey(runtime, 'restrict');

        await expect(
          users.where({ id: 1 }).updateFirst({
            name: 'Renamed',
            tags: (t) => [
              t.where({ name: 'TypeScript' }).updateAll({ name: 'Changed' }),
              t.where({ name: 'Rust' }).deleteAll(),
            ],
          }),
        ).rejects.toThrow(/user_tags_tag_id_fkey/);

        const userRows = await runtime.query<{ id: number; name: string }>(
          'select id, name from users order by id',
        );
        expect(userRows).toEqual([
          { id: 1, name: 'Alice' },
          { id: 2, name: 'Bob' },
        ]);
        expect(await tagRows(runtime)).toEqual(allSeededTags);
        expect(await userTagRows(runtime)).toEqual(allSeededUserTags);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst(): connect() then updateAll() in one array changes the tag the connect linked',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedTwoUsersWithTags(runtime);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 2 })
          .select('id', 'name')
          .include('tags', (tags) => tags.select('id', 'name').orderBy((t) => t.id.asc()))
          .updateFirst({
            tags: (t) => [
              t.connect({ id: TAG_RUST }),
              t.where({ name: 'Rust' }).updateAll({ name: 'Rust 2' }),
            ],
          });
        expectPerRelationStatements(runtime, strategy, 6);

        expect(updated).toEqual({
          id: 2,
          name: 'Bob',
          tags: [
            { id: TAG_GO, name: 'Go' },
            { id: TAG_RUST, name: 'Rust 2' },
          ],
        });
        expect(await tagRows(runtime)).toEqual([
          { id: TAG_GO, name: 'Go' },
          { id: TAG_RUST, name: 'Rust 2' },
          { id: TAG_TS, name: 'TypeScript' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
