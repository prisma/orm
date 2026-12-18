import { describe, expect, it } from 'vitest';
import {
  createReturningUsersCollection,
  createUsersCollection,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import { type PgIntegrationRuntime, seedPosts, seedUsers } from './runtime-helpers';

const ada = { id: 1, name: 'Ada', email: 'ada@example.com', invitedById: null };
const grace = { id: 2, name: 'Grace', email: 'grace@example.com', invitedById: null };

function outsideFilter(method: string) {
  return expect.objectContaining({
    code: 'ORM.ARGUMENT_INVALID',
    meta: expect.objectContaining({ method, problem: 'row-outside-filter' }),
  });
}

async function userRows(runtime: PgIntegrationRuntime) {
  return runtime.query<{ id: number; name: string; email: string }>(
    'select id, name, email from users order by id',
  );
}

describe('integration/a write through a filtered collection', () => {
  it(
    'create() writes a row inside the filter and returns it',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        const created = await users.where({ name: 'Ada' }).select('id', 'name').create(ada);

        expect({ created, rows: await userRows(runtime) }).toEqual({
          created: { id: 1, name: 'Ada' },
          rows: [{ id: 1, name: 'Ada', email: 'ada@example.com' }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'create() of a row outside the filter throws and writes nothing',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        await expect(users.where({ name: 'Ada' }).create(grace)).rejects.toThrow(
          outsideFilter('create()'),
        );
        expect(await userRows(runtime)).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'createAll() with one row outside the filter writes none of its rows, and createAndCount() writes rows inside it',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        await expect(users.where({ name: 'Ada' }).createAll([ada, grace])).rejects.toThrow(
          outsideFilter('createAll()'),
        );
        const afterRefusal = await userRows(runtime);
        const count = await createUsersCollection(runtime)
          .where((user) => user.email.like('%@example.com'))
          .createAndCount([ada, grace]);

        expect({ afterRefusal, count, rows: await userRows(runtime) }).toEqual({
          afterRefusal: [],
          count: 2,
          rows: [
            { id: 1, name: 'Ada', email: 'ada@example.com' },
            { id: 2, name: 'Grace', email: 'grace@example.com' },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a filter on a relation is checked against the row the create wrote',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        await expect(users.where((user) => user.posts.some()).create(ada)).rejects.toThrow(
          outsideFilter('create()'),
        );
        expect(await userRows(runtime)).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a filter on a relation is checked after the nested writes: some() is satisfied by them, and none() is broken by them',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);

        const created = await users
          .where((user) => user.posts.some())
          .select('id')
          .create({
            ...ada,
            posts: (posts) => posts.create([{ id: 10, title: 'First', views: 0 }]),
          });
        await expect(
          users
            .where((user) => user.posts.none((post) => post.views.gt(10)))
            .create({
              ...grace,
              posts: (posts) => posts.create([{ id: 11, title: 'Popular', views: 50 }]),
            }),
        ).rejects.toThrow(outsideFilter('create()'));

        expect({
          created,
          users: await userRows(runtime),
          posts: await runtime.query('select id, user_id from posts order by id'),
        }).toEqual({
          created: { id: 1 },
          users: [{ id: 1, name: 'Ada', email: 'ada@example.com' }],
          posts: [{ id: 10, user_id: 1 }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert() updates an existing row inside the filter, and refuses to update one outside it or to move one out of it, leaving it unchanged',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime);
        await seedUsers(runtime, [{ id: 1, name: 'Ada', email: 'ada@example.com' }]);
        await seedPosts(runtime, []);

        const updated = await users
          .where({ name: 'Ada' })
          .select('id', 'email')
          .upsert({
            create: ada,
            update: { email: 'ada@lovelace.org' },
            conflictOn: ['id'],
          });
        await expect(
          users.where({ name: 'Grace' }).upsert({
            create: { ...ada, name: 'Grace' },
            update: { name: 'Grace', email: 'grace@example.com' },
            conflictOn: ['id'],
          }),
        ).rejects.toThrow(
          expect.objectContaining({
            code: 'ORM.ARGUMENT_INVALID',
            meta: expect.objectContaining({ problem: 'existing-row-outside-filter' }),
          }),
        );
        await expect(
          users.where({ name: 'Ada' }).upsert({
            create: ada,
            update: { name: 'Grace' },
            conflictOn: ['id'],
          }),
        ).rejects.toThrow(outsideFilter('upsert()'));

        expect({ updated, rows: await userRows(runtime) }).toEqual({
          updated: { id: 1, email: 'ada@lovelace.org' },
          rows: [{ id: 1, name: 'Ada', email: 'ada@lovelace.org' }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
