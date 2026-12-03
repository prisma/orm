import type { BigDecimal } from '@internal/mysql/runtime';
import { describe, expectTypeOf, test } from 'vitest';
import type { FieldInputTypes, FieldOutputTypes } from '../fixtures/mariadb/generated/contract.d';

describe('a bare Decimal field in the emitted contract', () => {
  test('reads and writes a BigDecimal, and Decimal(as: string) decimal text', () => {
    type Purse = FieldOutputTypes['__unbound__']['Purse'];
    type PurseInput = FieldInputTypes['__unbound__']['Purse'];
    expectTypeOf<Purse['amount']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<Purse['code']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<PurseInput['amount']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<Purse['printed']>().toEqualTypeOf<string>();
  });
});
