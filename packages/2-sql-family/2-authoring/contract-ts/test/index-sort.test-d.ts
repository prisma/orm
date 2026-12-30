import { describe, expectTypeOf, test } from 'vitest';
import { field, model, sort } from '../src/contract-builder';
import type {
  DeferredIndexExpression,
  IndexConstraint,
  SortedColumnRef,
} from '../src/contract-dsl';
import { columnDescriptor } from './helpers/column-descriptor';

const int = () => field.column(columnDescriptor('pg/int4@1'));

describe('sort', () => {
  test('keeps the field name and the ordering as written', () => {
    model('Post', { fields: { id: int().id(), createdAt: int() } }).sql(({ cols }) => {
      expectTypeOf(sort(cols.createdAt, { direction: 'desc' })).toEqualTypeOf<
        SortedColumnRef<'createdAt', { direction: 'desc' }>
      >();
      return { table: 'post' };
    });
  });

  test('requires a direction or a nulls placement', () => {
    model('Post', { fields: { id: int().id(), createdAt: int() } }).sql(({ cols }) => {
      // @ts-expect-error an ordering names a direction, a nulls placement or both
      sort(cols.createdAt, {});
      return { table: 'post' };
    });
  });

  test('refuses a key other than direction and nulls', () => {
    model('Post', { fields: { id: int().id(), createdAt: int() } }).sql(({ cols }) => {
      // @ts-expect-error an ordering has only a direction and a nulls placement
      sort(cols.createdAt, { direction: 'desc', label: 'display' });
      // @ts-expect-error a misspelt direction is not dropped silently
      sort(cols.createdAt, { nulls: 'last', directon: 'desc' });
      return { table: 'post' };
    });
  });

  test('is not a column reference', () => {
    expectTypeOf<SortedColumnRef<'a'>>().not.toMatchTypeOf<{ readonly kind: 'columnRef' }>();
  });
});

describe('constraints.index', () => {
  test('takes sorted and plain columns, and keeps each field name and ordering', () => {
    model('Post', { fields: { id: int().id(), userId: int(), createdAt: int() } }).sql(
      ({ cols, constraints }) => {
        const index = constraints.index([cols.userId, sort(cols.createdAt, { direction: 'desc' })]);
        expectTypeOf<NonNullable<typeof index.fields>>().toEqualTypeOf<
          readonly ['userId', { readonly field: 'createdAt'; readonly direction: 'desc' }]
        >();
        expectTypeOf(index).toMatchTypeOf<IndexConstraint>();
        return { table: 'post', indexes: [index] };
      },
    );
  });

  test('refuses a sorted column in an expression index', () => {
    model('Post', { fields: { id: int().id(), createdAt: int() } }).sql(({ cols, constraints }) => {
      const sorted = sort(cols.createdAt, { direction: 'desc' });
      // @ts-expect-error an expression renders columns, not their order
      const fields: DeferredIndexExpression['fields'] = [sorted];
      const render: DeferredIndexExpression['render'] = (columns) =>
        columns.map((column) => column.name).join(', ');
      return {
        table: 'post',
        indexes: [constraints.index({ expression: { fields, render }, name: 'post_expr' })],
      };
    });
  });
});

describe('constraints without a column order', () => {
  const User = model('User', { fields: { id: int().id() } }).sql({ table: 'user' });

  test('constraints.id and constraints.unique refuse a sorted column', () => {
    model('Post', { fields: { id: int(), createdAt: int() } }).attributes(
      ({ fields, constraints }) => ({
        // @ts-expect-error a primary key has no column order
        id: constraints.id([fields.id, sort(fields.createdAt, { direction: 'desc' })]),
        uniques: [
          // @ts-expect-error a unique constraint has no column order
          constraints.unique(sort(fields.createdAt, { direction: 'desc' })),
        ],
      }),
    );
  });

  test('constraints.foreignKey refuses a sorted column', () => {
    model('Post', { fields: { id: int().id(), userId: int() } }).sql(({ cols, constraints }) => ({
      table: 'post',
      foreignKeys: [
        // @ts-expect-error a foreign key takes columns, not their order
        constraints.foreignKey(sort(cols.userId, { direction: 'desc' }), User.refs.id),
      ],
    }));
  });
});
