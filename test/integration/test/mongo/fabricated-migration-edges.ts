import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';

export type FabricatedMigrationEdgesPlan = {
  readonly origin?: { readonly storageHash: string } | null;
  readonly destination: { readonly storageHash: string };
  readonly operations: readonly unknown[];
};

export function buildFabricatedMigrationEdges(
  plan: FabricatedMigrationEdgesPlan,
): readonly AggregateMigrationEdgeRef[] {
  return [
    buildFabricatedMigrationEdge({
      currentSignatureStorageHash: plan.origin?.storageHash,
      destinationStorageHash: plan.destination.storageHash,
      operationCount: plan.operations.length,
    }),
  ];
}
