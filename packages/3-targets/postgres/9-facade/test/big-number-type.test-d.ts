import type { BigNumber as SharedBigNumber } from '@internal/type-implementations/big-number';
import { expectTypeOf, test } from 'vitest';
import type { BigNumber } from '../src/exports/contract-builder';
import type { BigNumber as ContractTypesBigNumber } from '../src/exports/contract-types';

test('the contract-builder and contract-types entries export the BigNumber type of the shared module', () => {
  expectTypeOf<BigNumber>().toEqualTypeOf<SharedBigNumber>();
  expectTypeOf<ContractTypesBigNumber>().toEqualTypeOf<SharedBigNumber>();
});
