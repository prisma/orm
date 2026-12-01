import type {
  ExtensionPackRef,
  FamilyPackRef,
  TargetPackRef,
} from '@internal/framework-components/components';
import { expectTypeOf, test } from 'vitest';
import type { SqlContractResult } from '../src/contract-types';

declare const family: FamilyPackRef<'sql'>;
declare const target: Omit<TargetPackRef<'sql', 'postgres'>, 'capabilities'> & {
  readonly defaultNamespaceId: 'public';
  readonly capabilities: readonly ['db.fromTarget', 'db.shared'];
};
declare const adapter: {
  readonly capabilities: readonly ['db.shared', 'db.fromAdapter'];
};
declare const first: Omit<ExtensionPackRef<'sql', 'postgres'>, 'capabilities'> & {
  readonly capabilities: readonly ['db.fromExtension'];
};

type Capabilities = SqlContractResult<{
  readonly family: typeof family;
  readonly target: typeof target;
  readonly adapter: typeof adapter;
  readonly requiredCapabilities: readonly 'conn.fromDefinition'[];
  readonly extensions: { readonly first: typeof first };
}>['requiredCapabilities'];

test('the keys of the target, the adapter and the definition, and none an extension declares', () => {
  expectTypeOf<Capabilities>().toEqualTypeOf<
    readonly string[] &
      readonly ('db.fromTarget' | 'db.shared' | 'db.fromAdapter' | 'conn.fromDefinition')[]
  >();
});
