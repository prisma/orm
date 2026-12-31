import { int4Column } from '@internal/adapter-postgres/column-types';
import { sql } from '@internal/sql-contract/sql-expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { MutationUpdateInput, UniqueKeyFieldList } from '../src/types';
import { createCollectionFor } from './collection-fixtures';
import { defineContract, field, model } from './contract-builder';
import type { Contract } from './fixtures/generated/contract';
import type { Contract as SoftDeleteContract } from './fixtures/soft-delete/generated/contract';
import type { TestContract } from './helpers';

const { collection: users } = createCollectionFor('User');
const { collection: userRoles } = createCollectionFor('UserRole');

const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const role = { userId: 1, roleId: 'r1', level: 1 };

const int = () => field.column(int4Column);

const wide = defineContract({
  models: {
    Reading: model('Reading', {
      fields: {
        id: int().id(),
        a: int(),
        b: int(),
        c: int(),
        d: int(),
        e: int(),
        f: int(),
        g: int(),
        h: int(),
        i: int(),
      },
    })
      .attributes(({ fields, constraints }) => ({
        uniques: [
          constraints.unique([
            fields.a,
            fields.b,
            fields.c,
            fields.d,
            fields.e,
            fields.f,
            fields.g,
            fields.h,
            fields.i,
          ]),
        ],
      }))
      .sql({ table: 'readings' }),
  },
});
type Wide = typeof wide;

const indexed = defineContract({
  models: {
    Ticket: model('Ticket', {
      fields: { id: int().id(), code: int(), venue: int(), label: int(), row: int(), seat: int() },
    }).sql(({ cols, constraints }) => ({
      table: 'tickets',
      indexes: [
        constraints.index([cols.seat, cols.row], { unique: true }),
        constraints.index([cols.code], { unique: true, map: 'tickets_code_key' }),
        constraints.index([cols.venue], { unique: true, where: sql`venue > 0` }),
        constraints.index({ expression: sql`abs(label)`, name: 'tickets_label_abs', unique: true }),
        constraints.index([cols.label]),
        constraints.index([cols.row], { unique: false }),
      ],
    })),
  },
});
type Indexed = typeof indexed;

describe('conflictOn names the fields of one unique key or of the primary key', () => {
  test('a model has one list per key, with a slot per field that takes any field of the key', () => {
    expectTypeOf<UniqueKeyFieldList<TestContract, 'User'>>().toEqualTypeOf<
      readonly ['id'] | readonly ['email']
    >();
    expectTypeOf<UniqueKeyFieldList<TestContract, 'UserRole'>>().toEqualTypeOf<
      readonly ['userId' | 'roleId', 'userId' | 'roleId']
    >();
  });

  test('a declared unique index over plain columns, including a partial one, is a key; an expression one and a plain index are not', () => {
    expectTypeOf<UniqueKeyFieldList<SoftDeleteContract, 'Seat'>>().toEqualTypeOf<
      readonly ['id'] | readonly ['row' | 'number', 'row' | 'number'] | readonly ['venue']
    >();
  });

  test('a defineContract unique index over plain columns, including a partial one, is a key; an expression one and a plain index are not', () => {
    expectTypeOf<UniqueKeyFieldList<Indexed, 'Ticket'>>().toEqualTypeOf<
      | readonly ['id']
      | readonly ['seat' | 'row', 'seat' | 'row']
      | readonly ['code']
      | readonly ['venue']
    >();
  });

  test('a key of nine fields is typed without listing its orderings', () => {
    type Fields = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i';
    expectTypeOf<UniqueKeyFieldList<Wide, 'Reading'>>().toEqualTypeOf<
      | readonly ['id']
      | readonly [Fields, Fields, Fields, Fields, Fields, Fields, Fields, Fields, Fields]
    >();
    const list: UniqueKeyFieldList<Wide, 'Reading'> = ['i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'];
    // @ts-expect-error eight of the nine fields are not the key
    const partial: UniqueKeyFieldList<Wide, 'Reading'> = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    void [list, partial];
  });

  test('upsert accepts the primary key and each unique key, in any order', () => {
    users.upsert({ create: ada, update: {}, conflictOn: ['id'] });
    users.upsert({ create: ada, update: {}, conflictOn: ['email'] });
    userRoles.upsert({ create: role, update: {}, conflictOn: ['userId', 'roleId'] });
    userRoles.upsert({ create: role, update: {}, conflictOn: ['roleId', 'userId'] });
  });

  test('upsert refuses a partial composite key, a field that is not a key, an empty list and the object form', () => {
    // @ts-expect-error part of a composite key is not a unique key
    userRoles.upsert({ create: role, update: {}, conflictOn: ['userId'] });
    // @ts-expect-error name is not a unique key
    users.upsert({ create: ada, update: {}, conflictOn: ['name'] });
    // @ts-expect-error two keys at once are not one key
    users.upsert({ create: ada, update: {}, conflictOn: ['id', 'email'] });
    // @ts-expect-error an empty list names no key
    users.upsert({ create: ada, update: {}, conflictOn: [] });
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

  test('a nested create takes the list of a key of the related model', () => {
    const accepted: MutationUpdateInput<Contract, 'User'> = {
      posts: (posts) =>
        posts.create([{ id: 1, title: 'A', views: 0 }], { onConflict: 'skip', conflictOn: ['id'] }),
    };
    const notAKey: MutationUpdateInput<Contract, 'User'> = {
      posts: (posts) =>
        // @ts-expect-error title is not a key of Post
        posts.create([{ id: 1, title: 'A', views: 0 }], {
          onConflict: 'skip',
          conflictOn: ['title'],
        }),
    };
    const wholeKey: MutationUpdateInput<Contract, 'Project'> = {
      related: (related) =>
        related.create(
          { id: 2, tenantId: 1, name: 'B' },
          { onConflict: 'connect', conflictOn: ['id', 'tenantId'] },
        ),
    };
    const partialKey: MutationUpdateInput<Contract, 'Project'> = {
      related: (related) =>
        // @ts-expect-error part of the key of Project
        related.create(
          { id: 2, tenantId: 1, name: 'B' },
          { onConflict: 'connect', conflictOn: ['id'] },
        ),
    };
    void [accepted, notAKey, wholeKey, partialKey];
  });
});
