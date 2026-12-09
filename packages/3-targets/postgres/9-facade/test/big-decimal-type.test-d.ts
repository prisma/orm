import type { BigDecimal as SharedBigDecimal } from '@internal/type-implementations/big-decimal';
import { expectTypeOf, test } from 'vitest';
import type { BigDecimal } from '../src/exports/contract-builder';
import type { BigDecimal as ContractTypesBigDecimal } from '../src/exports/contract-types';

test('the contract-builder and contract-types entries export the BigDecimal type of the shared module', () => {
  expectTypeOf<BigDecimal>().toEqualTypeOf<SharedBigDecimal>();
  expectTypeOf<ContractTypesBigDecimal>().toEqualTypeOf<SharedBigDecimal>();
});
