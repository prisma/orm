import type { MigrationPlan } from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { InvariantError } from '@internal/utils/invariant-error';

/** One migration of a plan, and which of the plan's operations are its own: those from `start` to before `end`. */
export interface MigrationStep {
  /** `undefined` for a plan that holds no migration, which only moves the signature or records the policies. */
  readonly edge: AggregateMigrationEdgeRef | undefined;
  readonly start: number;
  readonly end: number;
}

/** The migrations of `plan` in the order they are applied. A plan with none is one step without operations. */
export function migrationStepsOf(
  plan: Pick<MigrationPlan, 'operations'>,
  edges: readonly AggregateMigrationEdgeRef[],
): readonly MigrationStep[] {
  let end = 0;
  const steps = edges.map((edge) => {
    const start = end;
    end += edge.operationCount;
    return { edge, start, end };
  });
  if (end !== plan.operations.length) {
    throw new InvariantError(
      `plan.operations length (${plan.operations.length}) does not match sum of migrationEdges operationCount (${end})`,
    );
  }
  return steps.length === 0 ? [{ edge: undefined, start: 0, end: 0 }] : steps;
}

/** The directory of the step's migration, or `undefined` when it has none, as under `db update`. */
export function migrationNameOf(step: MigrationStep | undefined): string | undefined {
  const dirName = step?.edge?.dirName;
  return dirName === '' ? undefined : dirName;
}
