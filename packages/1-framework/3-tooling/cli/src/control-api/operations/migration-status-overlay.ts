import type { MigrationGraph } from '@internal/migration-tools/graph';
import { findPath, findPathWithInvariants } from '@internal/migration-tools/migration-graph';
import type { MigrationEdgeAnnotation } from '../../utils/formatters/migration-graph-labels';

export interface DeriveStatusEdgeAnnotationsInput {
  readonly graph: MigrationGraph;
  readonly targetHash: string;
  readonly originHash: string;
  readonly appliedMigrationHashes: ReadonlySet<string>;
  /**
   * The invariants the target requires that the database's signature does not record. When there
   * are any, the pending migrations are the route `db migrate` takes to provide them, every one of
   * which it runs, even one the ledger records, such as a data-only migration run before.
   */
  readonly requiredInvariants?: ReadonlySet<string>;
}

export function deriveStatusEdgeAnnotations(
  input: DeriveStatusEdgeAnnotationsInput,
): ReadonlyMap<string, MigrationEdgeAnnotation> {
  const annotations = new Map<string, MigrationEdgeAnnotation>();

  for (const edge of input.graph.migrationByHash.values()) {
    if (input.appliedMigrationHashes.has(edge.migrationHash)) {
      annotations.set(edge.migrationHash, { status: 'applied' });
    }
  }

  if (!input.graph.nodes.has(input.originHash)) {
    return annotations;
  }

  const required = input.requiredInvariants ?? new Set<string>();
  const invariantRoute =
    required.size > 0
      ? findPathWithInvariants(input.graph, input.originHash, input.targetHash, required)
      : null;
  if (invariantRoute !== null) {
    for (const edge of invariantRoute) {
      annotations.set(edge.migrationHash, {
        status: 'pending',
        ...(input.appliedMigrationHashes.has(edge.migrationHash) ? { runsAgain: true } : {}),
      });
    }
    return annotations;
  }

  const pendingPath = findPath(input.graph, input.originHash, input.targetHash);
  if (!pendingPath) {
    return annotations;
  }

  for (const edge of pendingPath) {
    if (input.appliedMigrationHashes.has(edge.migrationHash)) {
      continue;
    }
    annotations.set(edge.migrationHash, { status: 'pending' });
  }

  return annotations;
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
