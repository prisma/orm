import { describe, expectTypeOf, test } from 'vitest';
import type { UniqueKeyFieldList } from '../src/types';
import { createCollectionFor } from './collection-fixtures';
import type { TestContract } from './helpers';

const { collection: users } = createCollectionFor('User');
const { collection: userRoles } = createCollectionFor('UserRole');

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const role = { userId: 1, roleId: 'r1', level: 1 };

describe('conflictOn names the fields of one unique key or of the primary key', () => {
  test('a model has one list per key, its fields in any order', () => {
    expectTypeOf<UniqueKeyFieldList<TestContract, 'User'>>().toEqualTypeOf<
      readonly ['id'] | readonly ['email']
    >();
    expectTypeOf<UniqueKeyFieldList<TestContract, 'UserRole'>>().toEqualTypeOf<
      readonly ['userId', 'roleId'] | readonly ['roleId', 'userId']
    >();
  });

  test('upsert accepts the primary key and each unique key', () => {
    users.upsert({ create: ada, update: {}, conflictOn: ['id'] });
    users.upsert({ create: ada, update: {}, conflictOn: ['email'] });
    userRoles.upsert({ create: role, update: {}, conflictOn: ['userId', 'roleId'] });
    userRoles.upsert({ create: role, update: {}, conflictOn: ['roleId', 'userId'] });
  });

  test('upsert refuses a partial composite key, a field that is not a key, and the object form', () => {
    // @ts-expect-error part of a composite key is not a unique key
    userRoles.upsert({ create: role, update: {}, conflictOn: ['userId'] });
    // @ts-expect-error name is not a unique key
    users.upsert({ create: ada, update: {}, conflictOn: ['name'] });
    // @ts-expect-error two keys at once are not one key
    users.upsert({ create: ada, update: {}, conflictOn: ['id', 'email'] });
    // @ts-expect-error conflictOn takes field names, not values
    users.upsert({ create: ada, update: {}, conflictOn: { email: 'ada@example.com' } });
  });

  test('createAll and createAndCount take the same list', () => {
    users.createAll([ada], { onConflict: 'skip', conflictOn: ['email'] });
    users.createAndCount([ada], { onConflict: 'skip', conflictOn: ['id'] });
    userRoles.createAll([role], { onConflict: 'skip', conflictOn: ['roleId', 'userId'] });
    // @ts-expect-error name is not a unique key
    users.createAll([ada], { onConflict: 'skip', conflictOn: ['name'] });
    // @ts-expect-error part of a composite key is not a unique key
    userRoles.createAndCount([role], { onConflict: 'skip', conflictOn: ['roleId'] });
  });
});
