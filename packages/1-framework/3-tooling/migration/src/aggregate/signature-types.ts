import type { ContractSignatureRecord } from '@internal/contract/types';
import { EMPTY_CONTRACT_HASH } from '../constants';

/**
 * The fields of a {@link ContractSignatureRecord} that planning and verification read. They take this narrower type so that a caller can pass a signature it has only in part, such as one it built in memory for a run or in a test; every signature read from a database is a full `ContractSignatureRecord`, which fits it.
 */
export type ContractSignatureRecordLike = Pick<
  ContractSignatureRecord,
  'storageHash' | 'invariants'
>;

/** The contract hash a database is at: its signature's storage hash, or the empty contract when it has no signature. */
export function contractHashAtSignature(
  signature: Pick<ContractSignatureRecordLike, 'storageHash'> | null | undefined,
): string {
  return signature?.storageHash ?? EMPTY_CONTRACT_HASH;
}

/** The invariants of `required` the signature does not record, sorted. */
export function lackedInvariants(
  required: readonly string[],
  signature: { readonly invariants: readonly string[] } | null | undefined,
): readonly string[] {
  const recorded = new Set(signature?.invariants ?? []);
  return required.filter((id) => !recorded.has(id)).sort();
}
