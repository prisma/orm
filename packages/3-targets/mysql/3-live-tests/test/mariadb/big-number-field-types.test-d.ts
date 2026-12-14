import type { BigNumber } from '@internal/mysql/runtime';
import { describe, expectTypeOf, test } from 'vitest';
import type { FieldInputTypes, FieldOutputTypes } from '../fixtures/mariadb/generated/contract.d';

describe('a bare Decimal field in the emitted contract', () => {
  test('reads and writes a BigNumber, and Decimal(as: string) decimal text', () => {
    type Purse = FieldOutputTypes['__unbound__']['Purse'];
    type PurseInput = FieldInputTypes['__unbound__']['Purse'];
    expectTypeOf<Purse['amount']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<Purse['code']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<PurseInput['amount']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<Purse['printed']>().toEqualTypeOf<string>();
  });
});
