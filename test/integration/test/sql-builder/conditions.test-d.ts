import type { Db, Expression, Subquery } from '@internal/sql-builder/types';
import type { SqliteClient } from '@internal/sqlite/runtime';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract as SqliteContract } from '../sql-orm-client/fixtures/boolean-sqlite/generated/contract';
import type { Contract as PostgresContract } from '../sql-orm-client/fixtures/collection-methods/generated/contract';

declare const maybeId: number | null;
declare const db: Db<PostgresContract>;
declare const client: SqliteClient<SqliteContract>;
declare const noteIds: Subquery<{ id: { codecId: 'pg/int4@1'; nullable: false } }>;
declare const wideId: Expression<{ codecId: 'pg/int4@1'; nullable: boolean }>;
declare const pins: Subquery<{ pinned: { codecId: 'pg/bool@1'; nullable: true } }>;
declare const intIds: Expression<{
  codecId: 'pg/int4@1';
  nullable: false;
  many: true;
  elementNullable: false;
}>;
declare const maybeIntIds: Expression<{
  codecId: 'pg/int4@1';
  nullable: true;
  many: true;
  elementNullable: false;
}>;
declare const wideIntIds: Expression<{ codecId: 'pg/int4@1'; nullable: boolean; many: true }>;
declare const intIdsWithNulls: Expression<{
  codecId: 'pg/int4@1';
  nullable: false;
  many: true;
  elementNullable: true;
}>;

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
      expectTypeOf(fns.gt(f.id, wideId)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.lte(f.pinned, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(f.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(f.pinned, [true])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, noteIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(fns.gt(f.id, 1), pins)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, intIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(f.id, maybeIntIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, wideIntIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, intIdsWithNulls)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(intIds, intIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(intIds, maybeIntIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.eq(intIds, wideIntIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.eq(intIds, [1, null])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(maybeIntIds, [1])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.eq(maybeIntIds, null)).toEqualTypeOf<Condition<false>>();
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
  const accounts = client.sql.account;

  test('is of the boolean codec, and where and fns.and take a boolean column', () => {
    accounts.select('id').where((f, fns) => {
      expectTypeOf(fns.gt(f.id, 1)).toEqualTypeOf<
        Expression<{ codecId: 'sqlite/boolean@1'; nullable: false }>
      >();
      return fns.and(f.active, fns.gt(f.id, 1));
    });
    accounts.select('id').where((f) => f.active);
    // @ts-expect-error an integer column is not a condition
    accounts.select('id').where((f) => f.id);
  });
});
