import type { ContractSignatureRecord } from '@internal/contract/types';
import {
  compareDatabasePolicies,
  DATABASE_POLICIES_META_KEY,
  type DatabasePolicies,
} from '@internal/framework-components/control';

/** Why a marker's compare-and-swap failed, read from the marker as it is afterwards. */
export type SignatureSwapFailure =
  | { readonly kind: 'storageHashMoved'; readonly found: ContractSignatureRecord | null }
  | { readonly kind: 'policiesMoved'; readonly found: DatabasePolicies }
  | { readonly kind: 'policiesUnreadable'; readonly why: string }
  | { readonly kind: 'signatureChanged'; readonly found: ContractSignatureRecord }
  | { readonly kind: '%future added value' };

/**
 * Why the swap of a marker expected at `expectedStorageHash`, guarded by `checkedPolicies` when given,
 * failed. `found` is the marker read after the swap; MongoDB records the database's policies in the application space's marker, so they are read from it. When it holds both again, another process
 * changed the marker and changed it back while the swap ran.
 */
export function signatureSwapFailure(
  found: ContractSignatureRecord | null,
  expectedStorageHash: string,
  checkedPolicies: DatabasePolicies | undefined,
): SignatureSwapFailure {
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
