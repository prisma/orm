import type { ExtractCodecTypes, ExtractQueryOperationTypes } from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Functions } from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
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
declare const maybeCount: Column<'mysql/int@1', true>;
declare const total: Column<'mysql/bigint@1', false>;
declare const price: Column<'mysql/decimal@1', false>;

test('a MySQL contract types the operations by the first argument codec', () => {
  expectTypeOf(fns.add(count, 1)).toEqualTypeOf<Column<'mysql/int@1', false>>();
  expectTypeOf(fns.subtract(count, maybeCount)).toEqualTypeOf<Column<'mysql/int@1', true>>();
  expectTypeOf(fns.multiply(total, 2n)).toEqualTypeOf<Column<'mysql/bigint@1', false>>();
  expectTypeOf(fns.divide(price, price)).toEqualTypeOf<Column<'mysql/decimal@1', false>>();
  // @ts-expect-error an expression of another numeric codec
  fns.add(count, total);
});
