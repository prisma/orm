import type { ExtractCodecTypes, ExtractQueryOperationTypes } from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Functions } from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
import type { Contract } from '../sql-orm-client/fixtures/decimal-sqlite/generated/contract';

type Column<CodecId extends string, Nullable extends boolean> = Expression<{
  codecId: CodecId;
  nullable: Nullable;
}>;

declare const fns: Functions<{
  codecTypes: ExtractCodecTypes<Contract>;
  queryOperationTypes: ExtractQueryOperationTypes<Contract>;
}>;
declare const visits: Column<'sqlite/integer@1', false>;
declare const maybeVisits: Column<'sqlite/integer@1', true>;
declare const total: Column<'sqlite/bigint@1', false>;
declare const amount: Column<'sqlite/decimal@1', false>;

test('a SQLite contract types the operations by the first argument codec', () => {
  expectTypeOf(fns.add(visits, 1)).toEqualTypeOf<Column<'sqlite/integer@1', false>>();
  expectTypeOf(fns.subtract(visits, maybeVisits)).toEqualTypeOf<Column<'sqlite/integer@1', true>>();
  expectTypeOf(fns.multiply(total, 2n)).toEqualTypeOf<Column<'sqlite/bigint@1', false>>();
  expectTypeOf(fns.divide(maybeVisits, visits)).toEqualTypeOf<Column<'sqlite/integer@1', true>>();
  // @ts-expect-error an expression of another numeric codec
  fns.add(visits, total);
  // @ts-expect-error a SQLite Decimal is stored as text and has no numeric trait
  fns.add(amount, '1.5');
});
