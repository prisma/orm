import type { ExtractQueryOperationTypes } from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import type { Built, Emitted } from './parity-types';

type FamilyOperations = 'add' | 'subtract' | 'multiply' | 'divide';

test('a contract written in TypeScript lists the SQL family operations', () => {
  expectTypeOf<
    keyof ExtractQueryOperationTypes<Built<'sqliteParity'>>
  >().toEqualTypeOf<FamilyOperations>();
  expectTypeOf<FamilyOperations>().toExtend<
    keyof ExtractQueryOperationTypes<Built<'postgresParity'>>
  >();
});

test('an emitted contract lists the SQL family operations', () => {
  expectTypeOf<
    keyof ExtractQueryOperationTypes<Emitted<'sqliteParity'>>
  >().toEqualTypeOf<FamilyOperations>();
  expectTypeOf<FamilyOperations>().toExtend<
    keyof ExtractQueryOperationTypes<Emitted<'postgresParity'>>
  >();
});
