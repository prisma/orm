import type { Expression } from '@internal/sql-relational-core/expression';
import type { Subquery } from '@internal/sql-relational-core/functions';
import { describe, expectTypeOf, test } from 'vitest';
import type { LiveClient } from '../live-server';

type Condition<N extends boolean> = Expression<{ codecId: 'mysql/boolean@1'; nullable: N }>;

declare const db: LiveClient;
declare const maybeId: number | null;
declare const ids: Subquery<{ id: { codecId: 'mysql/int@1'; nullable: false } }>;
declare const parentIds: Subquery<{ parentId: { codecId: 'mysql/int@1'; nullable: true } }>;

describe('a condition in the query builder on MySQL', () => {
  test('where takes a boolean column and fns.and takes one as an operand', () => {
    db.sql.Item.select('id').where((f) => f.on);
    db.sql.Item.select('id').where((f, fns) => fns.and(f.on, fns.gt(f.id, 1)));
    // @ts-expect-error an integer column is not a condition
    db.sql.Item.select('id').where((f) => f.id);
  });

  test('is nullable when an operand is', () => {
    db.sql.Task.select('id').where((f, fns) => {
      expectTypeOf(fns.eq(f.parentId, null)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(f.id, maybeId)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(f.parentId, 1)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.gt(f.id, 1)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.lte(f.parentId, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(f.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(f.id, [f.parentId])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(f.id, ids)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(f.id, parentIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.exists(parentIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.and(fns.gt(f.id, 1), true)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.or(fns.gt(f.id, 1), fns.eq(f.parentId, 1))).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.and(fns.gt(f.id, 1), null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.or()).toEqualTypeOf<Condition<false>>();
      return fns.gt(f.id, 1);
    });
  });
});

describe('a condition in the ORM on MySQL', () => {
  test('where takes a boolean column and fns.and takes one as an operand', () => {
    db.orm.Item.where((item) => item.on);
    db.orm.Item.where((item, { fns }) => fns.and(item.on, fns.gt(item.id, 1)));
    // @ts-expect-error an integer column is not a condition
    db.orm.Item.where((item) => item.id);
  });

  test('is nullable when an operand is', () => {
    db.orm.Task.where((task, { fns }) => {
      expectTypeOf(fns.eq(task.parentId, null)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(task.id, maybeId)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(task.parentId, 1)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.gt(task.id, 1)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.lte(task.parentId, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(task.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(task.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(task.id, [task.parentId])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(task.id, ids)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(task.id, parentIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.exists(parentIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.and(fns.gt(task.id, 1), true)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.or(fns.gt(task.id, 1), task.parentId.eq(1))).toEqualTypeOf<
        Condition<true>
      >();
      expectTypeOf(fns.and(fns.gt(task.id, 1), null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.or()).toEqualTypeOf<Condition<false>>();
      return fns.gt(task.id, 1);
    });
  });
});
