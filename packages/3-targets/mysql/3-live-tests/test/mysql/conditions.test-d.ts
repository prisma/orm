import { all, type CodecField } from '@internal/sql-orm-client';
import type { Expression } from '@internal/sql-relational-core/expression';
import { expectTypeOf, test } from 'vitest';
import type { LiveContract } from '#live-types';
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

test('a MySQL condition in the ORM is of the boolean codec, a field comparison too, and where takes a boolean column', () => {
  db.orm.Item.where((item, { fns }) => {
    expectTypeOf(item.id.eq(1)).toEqualTypeOf<CodecField<LiveContract, 'mysql/boolean@1', false>>();
    const condition = fns.and(item.on, item.id.eq(1));
    expectTypeOf(condition).toEqualTypeOf<CodecField<LiveContract, 'mysql/boolean@1', false>>();
    expectTypeOf(fns.eq(item.id, 1)).toEqualTypeOf<
      CodecField<LiveContract, 'mysql/boolean@1', false>
    >();
    return condition;
  });
  db.orm.Item.where((item) => item.on);
  db.orm.Item.where(() => all());
  db.orm.Item.where({ id: 1 }).updateAll((item) => ({ on: item.id.gt(1) }));
  // @ts-expect-error
  db.orm.Item.where((item) => item.id);
});
