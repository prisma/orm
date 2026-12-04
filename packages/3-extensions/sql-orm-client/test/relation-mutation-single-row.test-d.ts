import { expectTypeOf, test } from 'vitest';
import type {
  MutationCreateInput,
  MutationUpdateInput,
  RelationMutationDeleteFirst,
  RelationMutationUpdateFirst,
} from '../src/types';
import type { Contract } from './fixtures/generated/contract';

type UserCreate = MutationCreateInput<Contract, 'User'>;
type UserUpdate = MutationUpdateInput<Contract, 'User'>;
type PostUpdate = MutationUpdateInput<Contract, 'Post'>;

test('a to-many relation updates or deletes one row after where()', () => {
  const update: UserUpdate = {
    posts: (posts) => {
      expectTypeOf(posts.where({ id: 1 }).updateFirst({ title: 'New' })).toEqualTypeOf<
        RelationMutationUpdateFirst<Contract, 'Post', 'public'>
      >();
      expectTypeOf(
        posts.where({ id: 1 }).deleteFirst(),
      ).toEqualTypeOf<RelationMutationDeleteFirst>();
      return [
        posts.where({ id: 1 }).updateFirst({ title: 'New' }),
        posts
          .where({ id: 2 })
          .where((post) => post.views.gt(1))
          .deleteFirst(),
      ];
    },
  };

  expectTypeOf(update).toExtend<UserUpdate>();
});

test('update and delete are typed as updateFirst and deleteFirst', () => {
  const update: UserUpdate = {
    posts: (posts) => {
      const one = posts.where({ id: 1 });
      expectTypeOf(one.update).toEqualTypeOf(one.updateFirst);
      expectTypeOf(one.delete).toEqualTypeOf(one.deleteFirst);
      return [one.update({ title: 'New' }), one.delete()];
    },
    profile: (profile) => profile.update({ bio: 'New' }),
  };

  expectTypeOf(update).toExtend<UserUpdate>();
});

test('a to-many relation refuses updateFirst() and deleteFirst() without where() and data that sets the parent link', () => {
  const bareUpdate: UserUpdate = {
    // @ts-expect-error
    posts: (posts) => posts.updateFirst({ title: 'New' }),
  };
  const bareDelete: UserUpdate = {
    // @ts-expect-error
    posts: (posts) => posts.deleteFirst(),
  };
  const parentLink: UserUpdate = {
    // @ts-expect-error
    posts: (posts) => posts.where({ id: 1 }).updateFirst({ userId: 2 }),
  };

  expectTypeOf([bareUpdate, bareDelete, parentLink]).toExtend<readonly unknown[]>();
});

test('a to-one relation updates or deletes the linked row, bare or after where()', () => {
  const update: UserUpdate = {
    profile: (profile) => profile.updateFirst({ bio: 'New' }),
  };
  const narrowed: UserUpdate = {
    profile: (profile) => profile.where({ bio: 'Old' }).where({ id: 1 }).deleteFirst(),
  };

  expectTypeOf([update, narrowed]).toExtend<readonly unknown[]>();
});

test('a relation the parent holds the key for updates and deletes the linked row, bare or after where()', () => {
  const update: PostUpdate = {
    author: (author) => author.where({ name: 'Ada' }).updateFirst({ name: 'Ada L.' }),
  };
  const deleted: UserUpdate = {
    invitedBy: (inviter) => inviter.deleteFirst(),
  };
  const narrowed: UserUpdate = {
    invitedBy: (inviter) => inviter.where({ name: 'Ada' }).deleteFirst(),
  };

  expectTypeOf([update, deleted, narrowed]).toExtend<readonly unknown[]>();
});

test('deleteFirst() is a type error on a relation the parent holds a required key for', () => {
  const bare: PostUpdate = {
    // @ts-expect-error
    author: (author) => author.deleteFirst(),
  };
  const narrowed: PostUpdate = {
    // @ts-expect-error
    author: (author) => author.where({ name: 'Ada' }).deleteFirst(),
  };

  expectTypeOf([bare, narrowed]).toExtend<readonly unknown[]>();
});

test('a relation through a junction updates or deletes one row after where()', () => {
  const update: UserUpdate = {
    tags: (tags) => [
      tags.where({ name: 'SQL' }).updateFirst({ name: 'Postgres' }),
      tags.where({ name: 'Go' }).deleteFirst(),
    ],
  };
  const bare: UserUpdate = {
    // @ts-expect-error
    tags: (tags) => tags.deleteFirst(),
  };

  expectTypeOf([update, bare]).toExtend<readonly unknown[]>();
});

test('a to-one relation has no updateAll() or deleteAll(), bare or after where()', () => {
  const bare: UserUpdate = {
    // @ts-expect-error
    profile: (profile) => profile.updateAll({ bio: 'New' }),
  };
  const narrowed: UserUpdate = {
    // @ts-expect-error
    profile: (profile) => profile.where({ bio: 'Old' }).deleteAll(),
  };

  expectTypeOf([bare, narrowed]).toExtend<readonly unknown[]>();
});

test('updateFirst() and deleteFirst() are type errors in create()', () => {
  const toOne: UserCreate = {
    name: 'Alice',
    email: 'alice@example.com',
    // @ts-expect-error
    profile: (profile) => profile.updateFirst({ bio: 'New' }),
  };
  const toMany: UserCreate = {
    name: 'Alice',
    email: 'alice@example.com',
    // @ts-expect-error
    posts: (posts) => posts.where({ id: 1 }).deleteFirst(),
  };

  expectTypeOf([toOne, toMany]).toExtend<readonly unknown[]>();
});
