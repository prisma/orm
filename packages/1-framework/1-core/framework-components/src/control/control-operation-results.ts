import type { Contract } from '@internal/contract/types';
import type { NonExhaustive } from '@internal/utils/types';
import type { DatabasePolicies, DatabasePoliciesComparison } from './database-policies';
import type { SchemaDiffIssue } from './schema-diff';

export const VERIFY_CODE_SIGNATURE_MISSING = 'CONTRACT.SIGNATURE_MISSING';
export const VERIFY_CODE_SIGNATURE_MISMATCH = 'CONTRACT.SIGNATURE_MISMATCH';
export const VERIFY_CODE_TARGET_MISMATCH = 'CONTRACT.TARGET_MISMATCH';
export const VERIFY_CODE_SCHEMA_FAILURE = 'CONTRACT.SCHEMA_VERIFICATION_FAILED';

export interface OperationContext {
  readonly contractPath?: string;
  readonly configPath?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface VerifyDatabaseResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly summary: string;
  readonly contract: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  readonly signature?: {
    readonly storageHash?: string;
    readonly profileHash?: string;
  };
  readonly target: {
    readonly expected: string;
    readonly actual?: string;
  };
  readonly missingCodecs?: readonly string[];
  readonly codecCoverageSkipped?: boolean;
  readonly meta?: {
    readonly configPath?: string;
    readonly contractPath: string;
  };
  readonly timings: {
    readonly total: number;
  };
}

/**
 * The issue-based schema-verify result. `ok` derives from the FAILURE list
 * only: a verify passes exactly when `schema.issues` is empty, post
 * strict-gating and control-policy disposition.
 *
 * `schema.warnings` carries warn-graded issues (an `observed`-policy
 * subject's drift, and any other `warn` disposition) in the same shape.
 * Warnings are informational — they never affect `ok` — but they MUST be
 * surfaced: an `observed` table that drifted yields `ok: true` with a
 * non-empty warnings channel, which is what distinguishes "watch without
 * failing" from full suppression. In the SQL families, an object on an
 * `observed` table that the contract does not declare reaches the warnings
 * only in strict mode.
 */
export interface VerifyDatabaseSchemaResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly summary: string;
  readonly contract: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  readonly target: {
    readonly expected: string;
    readonly actual?: string;
  };
  readonly schema: {
    readonly issues: readonly SchemaDiffIssue[];
    readonly warnings?: {
      readonly issues: readonly SchemaDiffIssue[];
    };
  };
  readonly meta?: {
    readonly configPath?: string;
    readonly contractPath?: string;
    readonly strict: boolean;
  };
  readonly timings: {
    readonly total: number;
  };
}

/** The two hashes a contract signature holds. */
export interface ContractSignatureHashes {
  readonly storageHash: string;
  readonly profileHash: string;
}

/** Whether two signatures hold the same hashes, `null` standing for no signature. */
export function sameContractSignatureHashes(
  a: ContractSignatureHashes | null,
  b: ContractSignatureHashes | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.storageHash === b.storageHash && a.profileHash === b.profileHash;
}

/** A contract space whose signature is to be written with its contract's hashes. */
export interface SpaceToSign {
  readonly space: string;
  readonly contract: Contract;
  /**
   * The space's signature as the caller read it before verifying the space, or `null` when it had none. The signature is written only while it still holds these hashes.
   */
  readonly expected: ContractSignatureHashes | null;
}

/**
 * A space whose signature now holds its contract's hashes: `created` when it had no signature, `updated` when it held the hashes in `previous`, `unchanged` when it already held the contract's.
 */
export type SpaceSigned =
  | {
      readonly status: 'created' | 'unchanged';
      readonly space: string;
      readonly contract: ContractSignatureHashes;
    }
  | {
      readonly status: 'updated';
      readonly space: string;
      readonly contract: ContractSignatureHashes;
      readonly previous: ContractSignatureHashes;
    };

/**
 * A space whose signature did not hold `expected`, the hashes the caller read before it verified the space, when the family came to write it. `found` is what the signature held instead. The signature was left as it was.
 */
export interface SpaceSignatureHashConflict {
  readonly status: 'conflict';
  readonly reason: 'storageHash';
  readonly space: string;
  readonly contract: ContractSignatureHashes;
  readonly expected: ContractSignatureHashes | null;
  readonly found: ContractSignatureHashes | null;
}

/**
 * The application space's signature no longer records the policies the caller checked: another process changed them, or they cannot be read. The family signs no space after it finds this, and leaves the signature as it was.
 */
export interface SpaceDatabasePoliciesConflict {
  readonly status: 'conflict';
  readonly reason: 'databasePolicies';
  readonly space: string;
  readonly checked: DatabasePolicies;
  readonly comparison: Exclude<DatabasePoliciesComparison, { readonly kind: 'held' }>;
}

export type SpaceSignConflict = NonExhaustive<
  SpaceSignatureHashConflict | SpaceDatabasePoliciesConflict,
  'reason'
>;

/** What signing did to one contract space's signature. */
export type SpaceSignOutcome = NonExhaustive<SpaceSigned | SpaceSignConflict, 'status', 'space'>;

/**
 * The signature of a contract space the project no longer has, with the storage hash the caller read: a leftover signature. ADR 212 requires a database's signatures to match the project's spaces, so a write of signatures removes the leftover signatures it is given, each only while it still holds `storageHash`.
 */
export interface LeftoverSignature {
  readonly space: string;
  readonly storageHash: string;
}

/** A leftover signature a write was given and did not remove, and why, in words for the user. */
export interface LeftoverSignatureNotRemoved extends LeftoverSignature {
  readonly reason: string;
}

/** What `signSpaces` did: each space's outcome, the leftover signatures it removed, and those it could not remove after its signatures were written. */
export interface SignSpacesResult {
  readonly outcomes: readonly SpaceSignOutcome[];
  readonly removedSignatures: readonly LeftoverSignature[];
  /** Leftover signatures it was given and could not remove after it had written the signatures, as a family that writes them one by one may report, with the cause. Absent when it removed every one it could remove. */
  readonly signaturesNotRemoved?: readonly LeftoverSignatureNotRemoved[];
}
