import type { ApplyQueryOperationTypes } from '@internal/sql-contract/types';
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

test("the family's map names the four operations, each with a field method", () => {
  expectTypeOf<Ops['add']>().toHaveProperty('fieldMethod');
  expectTypeOf<keyof Ops>().toEqualTypeOf<'add' | 'subtract' | 'multiply' | 'divide'>();
});

test('the form for codecs applies to the same map', () => {
  type Applied = ApplyQueryOperationTypes<SqlFamilyQueryOperationTypesForCodecs, CT>;
  expectTypeOf<Applied>().toExtend<Ops>();
  expectTypeOf<Ops>().toExtend<Applied>();
});
