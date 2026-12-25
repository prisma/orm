import type { ComputeColumnJsType } from '@internal/sql-relational-core/types';
import { expectTypeOf, test } from 'vitest';
import type { CodecTypes, Contract } from './fixtures/generated/contract';

type ColumnOf<Table extends string, Column extends string> = ComputeColumnJsType<
  Contract,
  'public',
  Table,
  Column,
  CodecTypes
>;

test('a column of a union of tables has the type it has in the tables that have it', () => {
  expectTypeOf<ColumnOf<'users', 'name'>>().toEqualTypeOf<string>();
  expectTypeOf<ColumnOf<'users' | 'posts', 'name'>>().toEqualTypeOf<string>();
  expectTypeOf<ColumnOf<'users' | 'posts', 'id'>>().toEqualTypeOf<number>();
  expectTypeOf<ColumnOf<'users' | 'posts', 'missing'>>().toBeNever();
});
