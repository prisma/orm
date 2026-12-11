import type { ExtractCodecTypes, ExtractQueryOperationTypes } from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Functions } from '@internal/sql-relational-core/functions';
import type { SqliteClient } from '@internal/sqlite/runtime';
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
declare const total: Column<'sqlite/bigint@1', false>;
declare const amount: Column<'sqlite/decimal@1', false>;
declare const maybeVisits: Column<'sqlite/integer@1', true>;
declare const ratio: Column<'sqlite/real@1', false>;
declare const count: Column<'sqlite/bigintnumber@1', false>;
declare const genericInt: Column<'sql/int@1', false>;
declare const genericFloat: Column<'sql/float@1', false>;
declare const db: SqliteClient<Contract>;

test('a SQLite contract types the operations by the first argument codec', () => {
  expectTypeOf(fns.add(visits, 1)).toEqualTypeOf<Column<'sqlite/integer@1', false>>();
  expectTypeOf(fns.multiply(total, 2n)).toEqualTypeOf<Column<'sqlite/bigint@1', false>>();
  // @ts-expect-error a SQLite Decimal is stored as text and has no numeric trait
  fns.add(amount, '1.5');
});

test('divide returns a real and integerDivide the first argument codec', () => {
  expectTypeOf(fns.divide(visits, 3)).toEqualTypeOf<Column<'sqlite/real@1', false>>();
  expectTypeOf(fns.divide(total, 2n)).toEqualTypeOf<Column<'sqlite/real@1', false>>();
  expectTypeOf(fns.divide(count, 3)).toEqualTypeOf<Column<'sqlite/real@1', false>>();
  expectTypeOf(fns.divide(ratio, 2)).toEqualTypeOf<Column<'sqlite/real@1', false>>();
  expectTypeOf(fns.integerDivide(count, 3)).toEqualTypeOf<Column<'sqlite/bigintnumber@1', false>>();
  expectTypeOf(fns.integerDivide(visits, 3)).toEqualTypeOf<Column<'sqlite/integer@1', false>>();
  expectTypeOf(fns.integerDivide(total, 2n)).toEqualTypeOf<Column<'sqlite/bigint@1', false>>();
  expectTypeOf(fns.integerDivide(maybeVisits, 3)).toEqualTypeOf<Column<'sqlite/integer@1', true>>();
  // @ts-expect-error a real has no integer division
  fns.integerDivide(ratio, 2);
  // @ts-expect-error a SQLite Decimal has no division
  fns.divide(amount, '2');
  // @ts-expect-error a SQLite Decimal has no integer division
  fns.integerDivide(amount, '2');
});

test('an integer column is set from integerDivide, not from divide', () => {
  db.sql.invoice.update((f, fns) => ({ visits: fns.integerDivide(f.visits, 3) }));
  // @ts-expect-error divide returns a real, which an integer column does not take
  db.sql.invoice.update((f, fns) => ({ visits: fns.divide(f.visits, 3) }));
});

test('the family int and float codecs divide as SQLite integers and reals do', () => {
  expectTypeOf(fns.divide(genericInt, 3)).toEqualTypeOf<Column<'sqlite/real@1', false>>();
  expectTypeOf(fns.divide(genericFloat, 2)).toEqualTypeOf<Column<'sqlite/real@1', false>>();
  expectTypeOf(fns.integerDivide(genericInt, 3)).toEqualTypeOf<Column<'sql/int@1', false>>();
  // @ts-expect-error a float has no integer division
  fns.integerDivide(genericFloat, 2);
});
