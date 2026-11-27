import type { Db, Expression, Subquery } from '@internal/sql-builder/types';
import type { SqliteClient } from '@internal/sqlite/runtime';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract as SqliteContract } from '../sql-orm-client/fixtures/boolean-sqlite/generated/contract';
import type { Contract as PostgresContract } from '../sql-orm-client/fixtures/collection-methods/generated/contract';

declare const maybeId: number | null;
declare const db: Db<PostgresContract>;
declare const client: SqliteClient<SqliteContract>;
declare const noteIds: Subquery<{ id: { codecId: 'pg/int4@1'; nullable: false } }>;
declare const pins: Subquery<{ pinned: { codecId: 'pg/bool@1'; nullable: true } }>;
declare const accountIds: Subquery<{ id: { codecId: 'sqlite/integer@1'; nullable: false } }>;
declare const admins: Subquery<{ admin: { codecId: 'sqlite/boolean@1'; nullable: true } }>;

describe('a condition in the query builder on Postgres', () => {
  type Condition<N extends boolean> = Expression<{ codecId: 'pg/bool@1'; nullable: N }>;
  const notes = db.public.notes;

  test('where takes a boolean column and fns.and takes one as an operand', () => {
    notes.select('id').where((f) => f.pinned);
    notes.select('id').where((f, fns) => fns.and(f.pinned, fns.gt(f.id, 1)));
    // @ts-expect-error a text column is not a condition
    notes.select('id').where((f) => f.title);
  });

  test('is nullable when an operand is', () => {
    notes.select('id').where((f, fns) => {
      expectTypeOf(fns.eq(f.pinned, null)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(f.id, maybeId)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(f.pinned, true)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.gt(f.id, 1)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.lte(f.pinned, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(f.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(f.pinned, [true])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, noteIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(fns.gt(f.id, 1), pins)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.exists(pins)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.and(fns.gt(f.id, 1), true)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.or(fns.gt(f.id, 1), f.pinned)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.and(fns.gt(f.id, 1), null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.or()).toEqualTypeOf<Condition<false>>();
      return f.pinned;
    });
  });
});

describe('a condition in the query builder on SQLite', () => {
  type Condition<N extends boolean> = Expression<{ codecId: 'sqlite/boolean@1'; nullable: N }>;
  const accounts = client.sql.account;

  test('where takes a boolean column and fns.and takes one as an operand', () => {
    accounts.select('id').where((f) => f.active);
    accounts.select('id').where((f, fns) => fns.and(f.active, fns.gt(f.id, 1)));
    // @ts-expect-error an integer column is not a condition
    accounts.select('id').where((f) => f.id);
  });

  test('is nullable when an operand is', () => {
    accounts.select('id').where((f, fns) => {
      expectTypeOf(fns.eq(f.admin, null)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(f.id, maybeId)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(f.admin, true)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.gt(f.id, 1)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.lte(f.admin, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(f.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(f.active, [f.admin])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, accountIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(f.active, admins)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.exists(admins)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.and(f.active, fns.gt(f.id, 1))).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.or(f.active, f.admin)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.and(f.active, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.or()).toEqualTypeOf<Condition<false>>();
      return f.active;
    });
  });
});
