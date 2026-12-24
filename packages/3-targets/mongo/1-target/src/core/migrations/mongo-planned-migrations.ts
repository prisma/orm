import type { MigrationPlan } from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { InvariantError } from '@internal/utils/invariant-error';

/** One migration of a plan, and which of the plan's operations are its own: those from `start` to before `end`. */
export interface PlannedMigration {
  /** `undefined` for a plan that holds no migration, which only moves the signature or records the policies. */
  readonly edge: AggregateMigrationEdgeRef | undefined;
  readonly start: number;
  readonly end: number;
}

/** The migrations of `plan` in the order they are applied. A plan with none is one entry without operations. */
export function plannedMigrationsOf(
  plan: Pick<MigrationPlan, 'operations'>,
  edges: readonly AggregateMigrationEdgeRef[],
): readonly PlannedMigration[] {
  let end = 0;
  const migrations = edges.map((edge) => {
    const start = end;
    end += edge.operationCount;
    return { edge, start, end };
  });
  if (end !== plan.operations.length) {
    throw new InvariantError(
      `plan.operations length (${plan.operations.length}) does not match sum of migrationEdges operationCount (${end})`,
    );
  }
  return migrations.length === 0 ? [{ edge: undefined, start: 0, end: 0 }] : migrations;
}

/** The directory of the migration, or `undefined` when it has none, as under `db update`. */
export function migrationNameOf(migration: PlannedMigration | undefined): string | undefined {
  const dirName = migration?.edge?.dirName;
  return dirName === '' ? undefined : dirName;
}
