import type { ContractSignatureRecord } from '@internal/contract/types';
import {
  compareDatabasePolicies,
  DATABASE_POLICIES_META_KEY,
  type DatabasePolicies,
} from '@internal/framework-components/control';
import type { NonExhaustive } from '@internal/utils/types';

/** Why a signature's compare-and-swap failed, read from the signature as it is afterwards. */
export type ContractSignatureSwapFailure = NonExhaustive<
  | { readonly kind: 'storageHashMoved'; readonly found: ContractSignatureRecord | null }
  | { readonly kind: 'policiesMoved'; readonly found: DatabasePolicies }
  | { readonly kind: 'policiesUnreadable'; readonly why: string }
  | { readonly kind: 'signatureChanged'; readonly found: ContractSignatureRecord },
  'kind'
>;

/**
 * Why the swap of a signature expected at `expectedStorageHash`, guarded by `checkedPolicies` when given,
 * failed. `found` is the signature read after the swap; MongoDB records the database's policies in the application space's signature, so they are read from it. When it holds both again, another process
 * changed the signature and changed it back while the swap ran.
 */
export function signatureSwapFailure(
  found: ContractSignatureRecord | null,
  expectedStorageHash: string,
  checkedPolicies: DatabasePolicies | undefined,
): ContractSignatureSwapFailure {
  if (found?.storageHash !== expectedStorageHash) return { kind: 'storageHashMoved', found };
  if (checkedPolicies === undefined) return { kind: 'signatureChanged', found };
  const comparison = compareDatabasePolicies(
    { policies: found.meta[DATABASE_POLICIES_META_KEY] },
    checkedPolicies,
  );
  switch (comparison.kind) {
    case 'moved':
      return { kind: 'policiesMoved', found: comparison.found };
    case 'unreadable':
      return { kind: 'policiesUnreadable', why: comparison.why };
    case 'held':
      return { kind: 'signatureChanged', found };
  }
}
