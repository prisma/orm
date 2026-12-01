import { isInvariantError } from '@internal/utils/invariant-error';
import {
  type RecordedStorageContract,
  recordStorageContract,
} from '../../control-api/operations/storage-contract';

export type RecordedAppliedContract =
  | RecordedStorageContract
  | { readonly kind: 'not-written'; readonly warning: string };

/**
 * Records the contract `db init` or `db update` applied, once the database has changed. A snapshot
 * it cannot write is a warning, as a ref it cannot write is: the database has already moved.
 */
export async function recordAppliedContract(
  args: Parameters<typeof recordStorageContract>[0],
): Promise<RecordedAppliedContract> {
  try {
    const recorded = await recordStorageContract(args);
    return recorded.ok ? recorded.value : notWritten(args.hash, recorded.failure);
  } catch (error) {
    if (isInvariantError(error)) throw error;
    return notWritten(args.hash, error);
  }
}

function notWritten(hash: string, error: unknown): RecordedAppliedContract {
  const reason = error instanceof Error ? error.message : String(error);
  return {
    kind: 'not-written',
    warning: `Could not write the contract snapshot of storage ${hash}: ${reason}. A later db update reads it as the contract the database is at, to resolve statements such as --rename. Once the snapshot store is writable, run this command again without statements: it applies nothing if the contract has not changed since, and writes the snapshot.`,
  };
}
