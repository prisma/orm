import type { ApplyOperationMethod } from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Functions } from '@internal/sql-relational-core/functions';
import type {
  NumericOperation,
  SqlFamilyQueryOperationTypes,
} from '@internal/sql-relational-core/query-operations';
import type { CodecTypes } from '@internal/target-postgres/codec-types';
import { expectTypeOf, test } from 'vitest';
import type { WhereFilter } from '../../src/exports/types';
import type { Contract } from '../fixtures/generated/contract';

type Column<CodecId extends string, Nullable extends boolean> = Expression<{
  codecId: CodecId;
  nullable: Nullable;
}>;

declare const fns: Functions<{
  codecTypes: CodecTypes;
  queryOperationTypes: SqlFamilyQueryOperationTypes<CodecTypes>;
}>;
declare const views: Column<'pg/int4@1', false>;
declare const bonus: Column<'pg/int4@1', true>;
declare const total: Column<'pg/int8@1', false>;
declare const price: Column<'pg/numeric@1', false>;
declare const title: Column<'pg/text@1', false>;
declare const method: ApplyOperationMethod<NumericOperation<CodecTypes>, 'pg/int4@1', false>;
declare const nullableMethod: ApplyOperationMethod<NumericOperation<CodecTypes>, 'pg/int4@1', true>;

test('a plain value or an expression of the same codec gives the first argument codec', () => {
  expectTypeOf(fns.add(views, 1)).toEqualTypeOf<Column<'pg/int4@1', false>>();
  expectTypeOf(fns.subtract(views, views)).toEqualTypeOf<Column<'pg/int4@1', false>>();
  expectTypeOf(fns.multiply(total, 2n)).toEqualTypeOf<Column<'pg/int8@1', false>>();
  expectTypeOf(fns.multiply(price, '1.5')).toEqualTypeOf<Column<'pg/numeric@1', false>>();
});

test('the result is nullable when either side is', () => {
  expectTypeOf(fns.add(bonus, 1)).toEqualTypeOf<Column<'pg/int4@1', true>>();
  expectTypeOf(fns.add(views, bonus)).toEqualTypeOf<Column<'pg/int4@1', true>>();
  expectTypeOf(fns.add(bonus, views)).toEqualTypeOf<Column<'pg/int4@1', true>>();
  expectTypeOf(fns.add(bonus, bonus)).toEqualTypeOf<Column<'pg/int4@1', true>>();
});

test('calls nest', () => {
  expectTypeOf(fns.multiply(fns.add(views, 1), 2)).toEqualTypeOf<Column<'pg/int4@1', false>>();
  expectTypeOf(fns.subtract(views, fns.subtract(bonus, views))).toEqualTypeOf<
    Column<'pg/int4@1', true>
  >();
});

test('an argument of another numeric codec, null or another type is refused', () => {
  // @ts-expect-error an expression of another numeric codec
  fns.add(views, total);
  // @ts-expect-error a plain null
  fns.add(views, null);
  // @ts-expect-error a plain null on a nullable first argument
  fns.add(bonus, null);
  // @ts-expect-error a value of another type
  fns.add(views, 'one');
  // @ts-expect-error a number for a bigint codec
  fns.multiply(total, 2);
});

test('a first argument that is not a numeric expression is refused', () => {
  // @ts-expect-error a codec without the numeric trait
  fns.add(title, 'x');
  // @ts-expect-error a plain value as the first argument
  fns.add(1, views);
});

test('the declaration applied to a codec id and a nullability is the field method', () => {
  expectTypeOf(method(1)).toEqualTypeOf<Column<'pg/int4@1', false>>();
  expectTypeOf(method(views)).toEqualTypeOf<Column<'pg/int4@1', false>>();
  expectTypeOf(method(bonus)).toEqualTypeOf<Column<'pg/int4@1', true>>();
  expectTypeOf(nullableMethod(1)).toEqualTypeOf<Column<'pg/int4@1', true>>();
  // @ts-expect-error an expression of another numeric codec
  method(total);
  // @ts-expect-error a plain null
  method(null);
  // @ts-expect-error a value of another type
  method('one');
});

test('an emitted contract types the operations through its own query operation types', () => {
  const filter: WhereFilter<Contract, 'public', 'users'> = (fields, fns) => {
    expectTypeOf(fns.add(fields.id, 1)).toEqualTypeOf<Column<'pg/int4@1', false>>();
    expectTypeOf(fns.divide(fields.id, 3)).toEqualTypeOf<Column<'pg/int4@1', false>>();
    // @ts-expect-error a value of another type
    fns.add(fields.id, 'one');
    return fns.gt(fns.add(fields.id, 1), 10);
  };
  expectTypeOf(filter).toBeFunction();
});
