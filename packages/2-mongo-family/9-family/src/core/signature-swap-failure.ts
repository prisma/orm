import type { ContractSignatureRecord } from '@internal/contract/types';
import type { NonExhaustive } from '@internal/utils/types';

/** Why a signature's compare-and-swap failed, read from the signature as it is afterwards. */
export type ContractSignatureSwapFailure = NonExhaustive<
  | { readonly kind: 'storageHashMoved'; readonly found: ContractSignatureRecord | null }
  | { readonly kind: 'signatureChanged'; readonly found: ContractSignatureRecord },
  'kind'
>;

/**
 * Why the swap of a signature expected at `expectedStorageHash` failed. `found` is the signature read after the swap. When it holds the hash again, another process changed the signature and changed it back while the swap ran.
 */
export function signatureSwapFailure(
  found: ContractSignatureRecord | null,
  expectedStorageHash: string,
): ContractSignatureSwapFailure {
  if (found?.storageHash !== expectedStorageHash) return { kind: 'storageHashMoved', found };
  return { kind: 'signatureChanged', found };
}
