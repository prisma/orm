/**
 * Read-only migration-graph queries commands need at the control-api seam.
 */

import {
  type ContractSignatureRecordLike,
  contractHashAtSignature,
} from '@internal/migration-tools/aggregate-verification';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import {
  findPath,
  findPathWithInvariants,
  isGraphNode,
} from '@internal/migration-tools/migration-graph';
import { ifDefined } from '@internal/utils/defined';
import type { NonExhaustive } from '@internal/utils/types';

/** True when the on-disk graph contains a path fromHash → toHash. */
export function hasMigrationPath(graph: MigrationGraph, fromHash: string, toHash: string): boolean {
  return findPath(graph, fromHash, toHash) !== null;
}

/**
 * True when neither of two contracts of the graph reaches the other, as after a merge of two branches
 * that each deployed or planned a migration. False when a rollback joins them: with A to B, B back to
 * A, and A to W, B reaches W, though each has a migration the other lacks. The empty contract is
 * where a history starts, so it is never one of them.
 */
export function haveSeparateMigrations(graph: MigrationGraph, a: string, b: string): boolean {
  return (
    [a, b].every((hash) => hash !== EMPTY_CONTRACT_HASH && isGraphNode(hash, graph)) &&
    !hasMigrationPath(graph, a, b) &&
    !hasMigrationPath(graph, b, a)
  );
}

/** True when migrations lead from `target` to `at` and none lead back: a database at `at` has already passed `target`. The empty contract is where every history starts, so going there is always going back on purpose. */
export function hasPassed(graph: MigrationGraph, at: string, target: string): boolean {
  return (
    target !== EMPTY_CONTRACT_HASH &&
    at !== target &&
    hasMigrationPath(graph, target, at) &&
    !hasMigrationPath(graph, at, target)
  );
}

/** The invariants `target` requires that the database at `signature` does not record. */
function missingInvariants(
  signature: ContractSignatureRecordLike | null | undefined,
  target: { readonly invariants: readonly string[] },
): ReadonlySet<string> {
  const recorded = new Set(signature?.invariants ?? []);
  return new Set(target.invariants.filter((invariant) => !recorded.has(invariant)));
}

/**
 * How a database at `signature` reaches `target` through migrations:
 * - `none-needed`: it is at the target and records every invariant the target requires;
 * - `on-disk`: a path on disk leads there and provides every such invariant it does not record, so
 *   `db migrate` alone moves it;
 * - `at-target-missing-invariants`: it is at the target's contract, but no migration on disk
 *   provides `missingInvariants`, and `migration plan` cannot write one, because a plan from a
 *   contract to itself is empty, so the migration is written by hand. `newMigration` is there when a
 *   migration ends at the target, so `migration new --from` it resolves: that writes a migration
 *   from the target to itself once the emitted contract is the target, which it already is unless
 *   `emitFirst`;
 * - `plan-needed`: the database is not at the target's contract, so a migration has to be planned,
 *   and it has to provide `missingInvariants`.
 *
 * @internal
 */
export type MigrationsToTarget = NonExhaustive<
  | { readonly kind: 'none-needed' }
  | { readonly kind: 'on-disk' }
  | {
      readonly kind: 'at-target-missing-invariants';
      readonly missingInvariants: readonly string[];
      readonly newMigration?: { readonly from: string; readonly emitFirst: boolean };
    }
  | { readonly kind: 'plan-needed'; readonly missingInvariants: readonly string[] },
  'kind'
>;

/** `space.emittedHash` is the contract the caller takes as emitted, as `PlanSpace.emittedHash` describes. */
export function migrationsToTarget(
  space: { readonly graph: MigrationGraph; readonly emittedHash?: string },
  signature: ContractSignatureRecordLike | null | undefined,
  target: { readonly hash: string; readonly invariants: readonly string[] },
): MigrationsToTarget {
  const from = contractHashAtSignature(signature);
  const missing = missingInvariants(signature, target);
  if (from === target.hash && missing.size === 0) return { kind: 'none-needed' };
  if (findPathWithInvariants(space.graph, from, target.hash, missing) !== null) {
    return { kind: 'on-disk' };
  }
  const missingInvariantIds = [...missing].sort();
  if (from !== target.hash) return { kind: 'plan-needed', missingInvariants: missingInvariantIds };
  return {
    kind: 'at-target-missing-invariants',
    missingInvariants: missingInvariantIds,
    ...ifDefined('newMigration', newMigrationAt(space, target.hash)),
  };
}

/**
 * The `migration new --from` that writes a migration from `hash` to itself, when a migration starts
 * or ends at `hash` so the command resolves it; `emitFirst` when `hash` is not the emitted contract,
 * which `migration new` writes the migration to.
 */
export function newMigrationAt(
  space: { readonly graph: MigrationGraph; readonly emittedHash?: string },
  hash: string,
): { readonly from: string; readonly emitFirst: boolean } | undefined {
  return space.graph.nodes.has(hash)
    ? { from: hash, emitFirst: space.emittedHash !== hash }
    : undefined;
}
