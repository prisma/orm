import type { Expression } from '@internal/sql-relational-core/expression';
import { expectTypeOf, test } from 'vitest';
import type { LiveClient } from '../live-server';

declare const db: LiveClient;

test('a MySQL condition in the query builder is of the boolean codec, and where and fns.and take a boolean column', () => {
  db.sql.Item.select('id').where((f, fns) => {
    expectTypeOf(fns.gt(f.id, 1)).toEqualTypeOf<
      Expression<{ codecId: 'mysql/boolean@1'; nullable: false }>
    >();
    return fns.and(f.on, fns.gt(f.id, 1));
  });
  db.sql.Item.select('id').where((f) => f.on);
  // @ts-expect-error an integer column is not a condition
  db.sql.Item.select('id').where((f) => f.id);
});

test('a MySQL condition in the ORM is of the boolean codec, nullable with a filter operand, and where takes a boolean column', () => {
  db.orm.Item.where((item, { fns }) => {
    const condition = fns.and(item.on, item.id.eq(1));
    expectTypeOf(condition).toEqualTypeOf<
      Expression<{ codecId: 'mysql/boolean@1'; nullable: true }>
    >();
    return condition;
  });
  db.orm.Item.where((item) => item.on);
  // @ts-expect-error an integer column is not a condition
  db.orm.Item.where((item) => item.id);
});
