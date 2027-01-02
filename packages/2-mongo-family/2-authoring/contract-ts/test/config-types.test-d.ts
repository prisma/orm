import type { Contract } from '@internal/contract/types';
import { test } from 'vitest';
import { typescriptContract, typescriptContractFromPath } from '../src/config-types';

declare const contract: Contract;

test('the config helpers take no defaultControlPolicy, which belongs in defineContract', () => {
  typescriptContract(contract, undefined, {});
  typescriptContractFromPath('./contract.ts', undefined, {});
  // @ts-expect-error not even managed, which would change nothing
  typescriptContract(contract, undefined, { defaultControlPolicy: 'managed' });
  // @ts-expect-error a policy set in the config comes too late
  typescriptContract(contract, undefined, { defaultControlPolicy: 'external' });
  // @ts-expect-error a policy set in the config comes too late
  typescriptContractFromPath('./contract.ts', undefined, { defaultControlPolicy: 'external' });
});
