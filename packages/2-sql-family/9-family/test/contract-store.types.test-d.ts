import { expectTypeOf, test } from 'vitest';
import type { SqlContractStore } from '../src/core/control-adapter';
import type { SqlControlAdapterDescriptor } from '../src/core/migrations/types';

test('a descriptor that declares a contract store supplies both of its methods', () => {
  expectTypeOf<SqlControlAdapterDescriptor<'postgres'>['contractStore']>().toEqualTypeOf<
    SqlContractStore<'postgres'> | undefined
  >();

  const storeOnly = {
    // @ts-expect-error a contract store without readContract is not one
    contractStore: { storeContract: async () => {} } satisfies SqlContractStore<'postgres'>,
  };
  void storeOnly;
});
