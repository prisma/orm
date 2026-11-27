import type {
  ApplyQueryOperationTypes,
  QueryOperationTypeEntry,
  QueryOperationTypesBase,
} from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import type {
  SqlFamilyQueryOperationTypes,
  SqlFamilyQueryOperationTypesForCodecs,
} from '../src/numeric-operations';

type CT = {
  'lib/int@1': { input: number; output: number; traits: readonly ['equality', 'order', 'numeric'] };
  'lib/text@1': { input: string; output: string; traits: readonly ['equality', 'textual'] };
};

type Ops = SqlFamilyQueryOperationTypes<CT>;

test('each entry carries a field method and is a query operation type entry', () => {
  expectTypeOf<Ops['add']>().toHaveProperty('fieldMethod');
  expectTypeOf<Ops['add']>().toExtend<QueryOperationTypeEntry>();
  expectTypeOf<Ops['subtract']>().toExtend<QueryOperationTypeEntry>();
  expectTypeOf<Ops['multiply']>().toExtend<QueryOperationTypeEntry>();
  expectTypeOf<Ops['divide']>().toExtend<QueryOperationTypeEntry>();
});

test("the family's map is a query operation types map", () => {
  expectTypeOf<Ops>().toExtend<QueryOperationTypesBase>();
  expectTypeOf<keyof Ops>().toEqualTypeOf<'add' | 'subtract' | 'multiply' | 'divide'>();
});

test('the form for codecs applies to the same map', () => {
  type Applied = ApplyQueryOperationTypes<SqlFamilyQueryOperationTypesForCodecs, CT>;
  expectTypeOf<Applied>().toExtend<Ops>();
  expectTypeOf<Ops>().toExtend<Applied>();
});
