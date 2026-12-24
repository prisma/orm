import { expectTypeOf, test } from 'vitest';
import type { buildMongoContractFromDefinition } from '../src/build-contract';
import type { AuthoredContractDefinition, ContractDefinition } from '../src/contract-definition';
import type { prepareIndexes } from '../src/prepare-indexes';

type BuilderInput = Parameters<typeof buildMongoContractFromDefinition>[0];

test('the builder does not take a definition whose index choices are not settled yet', () => {
  expectTypeOf<AuthoredContractDefinition>().not.toExtend<BuilderInput>();
});

test('prepareIndexes takes an authored definition and gives the one the builder takes', () => {
  expectTypeOf<Parameters<typeof prepareIndexes>[0]>().toEqualTypeOf<AuthoredContractDefinition>();
  expectTypeOf<ReturnType<typeof prepareIndexes>['definition']>().toExtend<BuilderInput>();
  expectTypeOf<ContractDefinition>().toExtend<AuthoredContractDefinition>();
});
