import type { ExtractCodecTypes, ExtractQueryOperationTypes } from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Functions } from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
import type { BigDecimal } from '../src/exports/contract-builder';
import type { MysqlClient } from '../src/runtime/mysql';
import type { Contract } from './fixtures/generated/contract';

type Column<CodecId extends string, Nullable extends boolean> = Expression<{
  codecId: CodecId;
  nullable: Nullable;
}>;

declare const fns: Functions<{
  codecTypes: ExtractCodecTypes<Contract>;
  queryOperationTypes: ExtractQueryOperationTypes<Contract>;
}>;
declare const count: Column<'mysql/int@1', false>;
declare const total: Column<'mysql/bigint@1', false>;
declare const visits: Column<'mysql/bigintnumber@1', false>;
declare const maybeCount: Column<'mysql/int@1', true>;
declare const price: Column<'mysql/decimal@1', false>;
declare const ratio: Column<'mysql/double@1', false>;
declare const amount: Column<'mysql/decimal-bigdecimal@1', false>;
declare const one: BigDecimal;
declare const db: MysqlClient<Contract>;

test('a MySQL contract types the operations by the first argument codec', () => {
  expectTypeOf(fns.add(count, 1)).toEqualTypeOf<Column<'mysql/int@1', false>>();
  expectTypeOf(fns.multiply(total, 2n)).toEqualTypeOf<Column<'mysql/bigint@1', false>>();
});

test('divide returns a decimal, or a double for a double, and integerDivide the first argument codec', () => {
  expectTypeOf(fns.divide(count, 3)).toEqualTypeOf<Column<'mysql/decimal@1', false>>();
  expectTypeOf(fns.divide(total, 2n)).toEqualTypeOf<Column<'mysql/decimal@1', false>>();
  expectTypeOf(fns.divide(visits, 3)).toEqualTypeOf<Column<'mysql/decimal@1', false>>();
  expectTypeOf(fns.divide(price, price)).toEqualTypeOf<Column<'mysql/decimal@1', false>>();
  expectTypeOf(fns.divide(ratio, 2)).toEqualTypeOf<Column<'mysql/double@1', false>>();
  expectTypeOf(fns.integerDivide(count, 3)).toEqualTypeOf<Column<'mysql/int@1', false>>();
  expectTypeOf(fns.integerDivide(total, 2n)).toEqualTypeOf<Column<'mysql/bigint@1', false>>();
  expectTypeOf(fns.integerDivide(visits, 3)).toEqualTypeOf<Column<'mysql/bigintnumber@1', false>>();
  expectTypeOf(fns.integerDivide(maybeCount, 3)).toEqualTypeOf<Column<'mysql/int@1', true>>();
  // @ts-expect-error a decimal has no integer division
  fns.integerDivide(price, price);
  // @ts-expect-error a double has no integer division
  fns.integerDivide(ratio, 2);
});

test('an int column is set from integerDivide, not from divide', () => {
  db.sql.Post.update((f, fns) => ({ authorId: fns.integerDivide(f.authorId, 3) }));
  // @ts-expect-error divide returns a decimal, which an int column does not take
  db.sql.Post.update((f, fns) => ({ authorId: fns.divide(f.authorId, 3) }));
});

test('a BigDecimal column keeps its codec through every operation but integerDivide, as a decimal column does', () => {
  expectTypeOf(fns.add(amount, one)).toEqualTypeOf<Column<'mysql/decimal-bigdecimal@1', false>>();
  expectTypeOf(fns.multiply(amount, amount)).toEqualTypeOf<
    Column<'mysql/decimal-bigdecimal@1', false>
  >();
  expectTypeOf(fns.divide(amount, one)).toEqualTypeOf<
    Column<'mysql/decimal-bigdecimal@1', false>
  >();
  // @ts-expect-error a decimal has no integer division
  fns.integerDivide(amount, one);
});
