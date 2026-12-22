import type { HasCapabilities } from '@internal/sql-contract/capability-providers';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';
import type { NonExhaustive } from '@internal/utils/types';
import type { LockStrength, LockWaitPolicy } from './types';

/** What a row lock was combined with when it was refused, as `meta.conflict` of `ORM.LOCK_INCOMPATIBLE`. */
export type LockConflict = NonExhaustive<
  | 'distinct'
  | 'distinctOn'
  | 'groupBy'
  | 'having'
  | 'aggregate'
  | 'subquery'
  | 'include'
  | 'includeRefinement'
  | 'mutation'
>;

/** The `ORM.LOCK_INCOMPATIBLE` error for a lock refused because of `conflict`. */
export function lockIncompatible(conflict: LockConflict, message: string): StructuredError {
  return structuredError('ORM.LOCK_INCOMPATIBLE', message, { meta: { conflict } });
}

/** The capability each lock strength needs. */
export const lockStrengthCapabilities = {
  forUpdate: 'db.forUpdate',
  forNoKeyUpdate: 'db.forNoKeyUpdate',
  forShare: 'db.forShare',
  forKeyShare: 'db.forKeyShare',
} as const satisfies Record<LockStrength, string>;

/** The capability each locking option needs; the wait-policy keys equal the `LockWaitPolicy` values. */
export const lockOptionCapabilities = {
  of: 'db.lockOf',
  nowait: 'db.lockNowait',
  skipLocked: 'db.lockSkipLocked',
} as const satisfies Record<'of' | LockWaitPolicy, string>;

export type LockStrengthCapabilities = typeof lockStrengthCapabilities;
export type LockOptionCapabilities = typeof lockOptionCapabilities;

/** The wait-policy options of a locking method; each key exists only when its capability is in `Capabilities`, the contract's list of required capabilities. */
export type LockWaitOptions<Capabilities> =
  | (HasCapabilities<Capabilities, LockOptionCapabilities['nowait']> extends true
      ? { readonly nowait?: true; readonly skipLocked?: never }
      : never)
  | (HasCapabilities<Capabilities, LockOptionCapabilities['skipLocked']> extends true
      ? { readonly skipLocked?: true; readonly nowait?: never }
      : never)
  | { readonly nowait?: never; readonly skipLocked?: never };

/** The wait-policy options as a locking method receives them at run time. */
export interface LockWaitRequest {
  readonly nowait?: true;
  readonly skipLocked?: true;
}

/** Turns `{ nowait, skipLocked }` into a wait policy, refusing both together with `ORM.ARGUMENT_INVALID`. */
export function lockWaitPolicyOf(
  methodName: string,
  options: LockWaitRequest | undefined,
): LockWaitPolicy | undefined {
  if (options?.nowait && options.skipLocked) {
    throw structuredError(
      'ORM.ARGUMENT_INVALID',
      `${methodName}() takes nowait or skipLocked, not both`,
      { meta: { method: methodName } },
    );
  }
  if (options?.nowait) return 'nowait';
  if (options?.skipLocked) return 'skipLocked';
  return undefined;
}
