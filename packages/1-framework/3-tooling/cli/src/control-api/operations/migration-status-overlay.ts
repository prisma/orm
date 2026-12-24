import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import {
  findPath,
  findPathWithDecision,
  type UnsatisfiedInvariants,
} from '@internal/migration-tools/migration-graph';
import type { MigrationEdgeAnnotation } from '../../utils/formatters/migration-graph-labels';

export interface DeriveStatusEdgeAnnotationsInput {
  readonly graph: MigrationGraph;
  readonly targetHash: string;
  readonly originHash: string;
  readonly appliedMigrationHashes: ReadonlySet<string>;
  /** The invariants the target requires that the space's signature does not record, which `db migrate` routes through the migrations that provide. */
  readonly requiredInvariants?: ReadonlySet<string>;
}

/** The status of each migration, and, when no route provides the required invariants, why. */
export interface StatusOverlay {
  readonly annotations: ReadonlyMap<string, MigrationEdgeAnnotation>;
  /** The migrations `db migrate` runs, in order; empty when it would refuse. */
  readonly route: readonly MigrationEdge[];
  /** Present when no route provides the required invariants, where `db migrate` refuses. */
  readonly unsatisfied?: UnsatisfiedInvariants;
}

/**
 * Every migration on the route `db migrate` takes from the origin to the target is pending, marked
 * `runsAgain` when the ledger records it as applied; every other migration the ledger records is
 * applied. The route is the pathfinder's, with the inputs `db migrate` gives it. When no route
 * provides the required invariants, the structural route's migrations the ledger does not record
 * are pending, and `unsatisfied` says why.
 */
export function deriveStatusOverlay(input: DeriveStatusEdgeAnnotationsInput): StatusOverlay {
  const annotations = new Map<string, MigrationEdgeAnnotation>();
  const applied = input.appliedMigrationHashes;

  for (const edge of input.graph.migrationByHash.values()) {
    if (applied.has(edge.migrationHash)) {
      annotations.set(edge.migrationHash, { status: 'applied' });
    }
  }

  if (!input.graph.nodes.has(input.originHash)) {
    return { annotations, route: [] };
  }

  const outcome = findPathWithDecision(input.graph, input.originHash, input.targetHash, {
    required: input.requiredInvariants ?? new Set<string>(),
  });
  if (outcome.kind === 'ok') {
    for (const edge of outcome.decision.selectedPath) {
      annotations.set(edge.migrationHash, {
        status: 'pending',
        ...(applied.has(edge.migrationHash) ? { runsAgain: true } : {}),
      });
    }
    return { annotations, route: outcome.decision.selectedPath };
  }

  for (const edge of findPath(input.graph, input.originHash, input.targetHash) ?? []) {
    if (!applied.has(edge.migrationHash)) {
      annotations.set(edge.migrationHash, { status: 'pending' });
    }
  }
  return {
    annotations,
    route: [],
    ...(outcome.kind === 'unsatisfiable' ? { unsatisfied: outcome } : {}),
  };
}

export function appliedHashesFromLedger(
  ledgerEntries: ReadonlyArray<{ readonly migrationHash: string }>,
): ReadonlySet<string> {
  return new Set(ledgerEntries.map((entry) => entry.migrationHash));
}

export function statusForMigrationHash(
  migrationHash: string,
  annotations: ReadonlyMap<string, MigrationEdgeAnnotation>,
): 'applied' | 'pending' | null {
  const status = annotations.get(migrationHash)?.status;
  return status ?? null;
}
