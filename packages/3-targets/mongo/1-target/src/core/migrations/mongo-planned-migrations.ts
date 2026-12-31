import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { InvariantError } from '@internal/utils/invariant-error';

/** One migration of a plan, and which of the plan's operations are its own: those from `start` to before `end`. */
export interface PlannedMigration {
  readonly edge: AggregateMigrationEdgeRef;
  readonly start: number;
  readonly end: number;
}

/** The migrations of a plan in the order they run. */
export function plannedMigrationsOf(
  operationCount: number,
  edges: readonly AggregateMigrationEdgeRef[],
): readonly PlannedMigration[] {
  let end = 0;
  const migrations = edges.map((edge) => {
    const start = end;
    end += edge.operationCount;
    return { edge, start, end };
  });
  if (end !== operationCount) {
    throw new InvariantError(
      `plan.operations length (${operationCount}) does not match sum of migrationEdges operationCount (${end})`,
    );
  }
  return migrations;
}
