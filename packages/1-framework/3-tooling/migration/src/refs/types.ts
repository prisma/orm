import type { MigrationEdge, MigrationGraph } from '../graph';
import type { Refs } from '../refs';
import type { MigrationDirResolution } from './migration-dir-path';

/** Context required to resolve a contract or migration reference. */
export interface RefResolutionContext {
  readonly graph: MigrationGraph;
  readonly refs: Refs;
  /**
   * Hash of the on-disk contract (`contract.json`). Required to resolve the
   * `@contract` reserved reference, which is an offline-resolvable alias for
   * "the working contract the app carries."
   */
  readonly contractHash?: string;
  /** Without it, a path to a migration directory names nothing. */
  readonly migrationDirResolution?: MigrationDirResolution;
}

export type ContractRefProvenance =
  | { readonly kind: 'hash'; readonly input: string }
  | { readonly kind: 'ref'; readonly refName: string }
  | { readonly kind: 'migration-to'; readonly dirName: string }
  | { readonly kind: 'migration-from'; readonly dirName: string }
  /**
   * Resolved from the `@contract` reserved reference — the hash of the on-disk
   * working contract (`contract.json`). Offline-resolvable.
   */
  | { readonly kind: 'reserved-contract' }
  /**
   * Resolved from the `@db` reserved reference. The `hash` field is a placeholder
   * that must not be used: callers that accept `@db` test `isLiveSignatureRef`
   * before parsing and resolve it from the live signature.
   */
  | { readonly kind: 'reserved-db' }
  /**
   * Resolved from the `@empty` reserved reference — the empty contract
   * (`EMPTY_CONTRACT_HASH`), the origin with no prior storage state.
   * Offline-resolvable.
   */
  | { readonly kind: 'reserved-empty' }
  | { readonly kind: '%future added value' };

/** A resolved contract reference: the target hash and how it was derived. */
export interface ContractRef {
  readonly hash: string;
  readonly provenance: ContractRefProvenance;
}

export type MigrationRefProvenance =
  | { readonly kind: 'dir-name'; readonly dirName: string }
  | { readonly kind: 'hash'; readonly input: string }
  | { readonly kind: '%future added value' };

/** A resolved migration reference. */
export interface MigrationRef {
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string;
  readonly to: string;
  readonly provenance: MigrationRefProvenance;
}

export interface RefResolutionNotFound {
  readonly kind: 'not-found';
  readonly input: string;
  readonly grammar: 'contract' | 'migration' | (string & {});
  /** Why a path names nothing, when the input looks like one. */
  readonly reason?: string;
}

export interface RefResolutionAmbiguous {
  readonly kind: 'ambiguous';
  readonly input: string;
  readonly candidates: readonly string[];
  readonly grammar: 'contract' | 'migration' | (string & {});
}

export interface RefResolutionWrongGrammar {
  readonly kind: 'wrong-grammar';
  readonly input: string;
  readonly expectedGrammar: 'contract' | 'migration' | (string & {});
  readonly message: string;
  readonly fix: string;
}

export interface RefResolutionInvalidFormat {
  readonly kind: 'invalid-format';
  readonly input: string;
  readonly reason: string;
}

export type RefResolutionError =
  | RefResolutionNotFound
  | RefResolutionAmbiguous
  | RefResolutionWrongGrammar
  | RefResolutionInvalidFormat
  | { readonly kind: '%future added value'; readonly input: string };

const FULL_HASH_PATTERN = /^([0-9a-f]{64}|empty)$/;
const HEX_PREFIX_PATTERN = /^[0-9a-f]{6,}$/;

export function isFullHash(input: string): boolean {
  return FULL_HASH_PATTERN.test(input);
}

export function isHexPrefix(input: string): boolean {
  return HEX_PREFIX_PATTERN.test(input);
}

export function findEdgeByDirName(
  graph: MigrationGraph,
  dirName: string,
): MigrationEdge | undefined {
  for (const edges of graph.forwardChain.values()) {
    for (const edge of edges) {
      if (edge.dirName === dirName) return edge;
    }
  }
  return undefined;
}
