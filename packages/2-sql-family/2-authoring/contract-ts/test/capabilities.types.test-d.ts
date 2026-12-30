import type {
  ExtensionPackRef,
  FamilyPackRef,
  TargetPackRef,
} from '@internal/framework-components/components';
import { expectTypeOf, test } from 'vitest';
import type { ContractInput } from '../src/contract-dsl';
import type { SqlContractResult } from '../src/contract-types';

declare const family: FamilyPackRef<'sql'>;
declare const target: TargetPackRef<'sql', 'postgres'> & {
  readonly defaultNamespaceId: 'public';
  readonly capabilities: readonly ['db.fromTarget', 'db.shared'];
};
declare const adapter: {
  readonly capabilities: readonly ['db.shared', 'db.fromAdapter'];
};
declare const first: ExtensionPackRef<'sql', 'postgres'> & {
  readonly capabilities: readonly ['db.fromExtension'];
};

type Capabilities = SqlContractResult<{
  readonly family: typeof family;
  readonly target: typeof target;
  readonly adapter: typeof adapter;
  readonly requiredCapabilities: readonly 'conn.fromDefinition'[];
  readonly extensions: { readonly first: typeof first };
}>['requiredCapabilities'];

test('the keys the definition lists, and none its target, adapter or extensions carry', () => {
  expectTypeOf<Capabilities>().toEqualTypeOf<
    readonly string[] & readonly 'conn.fromDefinition'[]
  >();
});

test('the adapter a definition is built with declares no capabilities', () => {
  expectTypeOf<'capabilities'>().not.toExtend<keyof NonNullable<ContractInput['adapter']>>();
});
