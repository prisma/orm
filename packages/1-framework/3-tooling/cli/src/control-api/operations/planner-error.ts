import type { ResolvedMigrationStatement } from '@internal/framework-components/control';
import type { ContractSpaceAggregate } from '@internal/migration-tools/aggregate-loading';
import { type PlannerError, requireHeadRef } from '@internal/migration-tools/aggregate-planning';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { CliStructuredError } from '../../utils/cli-errors';
import { dbInitPlanningFailedError } from '../../utils/db-init-failure';
import {
  errorExtensionNoInvariantPath,
  errorExtensionPathUnreachable,
  type UnplannableExtensionSpace,
} from '../../utils/extension-path-failure';
import { planningRefusedError } from '../../utils/planning-refused-error';
import type { CliInvocation } from '../../utils/printed-command';
import type { StatementText } from '../statements/statement-text';
import { noInvariantPathOf } from './no-invariant-path';
import type { MigrationPlanArguments } from './plan-arguments';

/** The error `db init` or `db update` reports when the aggregate planner fails. */
export function mapPlannerError(
  error: PlannerError,
  context: {
    readonly action: 'dbInit' | 'dbUpdate';
    readonly aggregate: ContractSpaceAggregate;
    readonly signatureRows: ReadonlyMap<
      string,
      { readonly storageHash: string; readonly invariants: readonly string[] }
    >;
    readonly invocation: CliInvocation;
    /** The `migration plan` that takes the database where `db update` was going. */
    readonly migrationPlan: MigrationPlanArguments;
    readonly statements: readonly StatementText[];
    readonly resolved: readonly ResolvedMigrationStatement[];
    /** The target whose planner refused, as the config names it. */
    readonly targetId: string;
  },
): CliStructuredError {
  if (error.kind === 'planFromDiffFailed') {
    return context.action === 'dbInit'
      ? dbInitPlanningFailedError(error.conflicts, {
          migrationPlanOrigin: context.migrationPlan.from,
          invocation: context.invocation,
          targetId: context.targetId,
        })
      : planningRefusedError(error.conflicts, {
          invocation: context.invocation,
          migrationPlan: context.migrationPlan,
          statements: context.statements,
          resolved: context.resolved,
          targetId: context.targetId,
        });
  }
  if (error.kind === 'policyConflict') {
    throw new InvariantError(
      `The planner refused the planning policy db init and db update give it, which plans the app space from the diff and walks every extension space's graph: ${error.detail}`,
    );
  }
  if (error.kind !== 'extensionPathUnreachable' && error.kind !== 'extensionPathUnsatisfiable') {
    const later: FutureCase = error.kind;
    throw new InvariantError(`The planner failed with an error of kind "${later}".`);
  }
  const space = context.aggregate.extensions.find(({ spaceId }) => spaceId === error.spaceId);
  if (space === undefined) {
    throw new InvariantError(
      `The planner named extension space "${error.spaceId}", which the aggregate does not hold.`,
    );
  }
  const headRef = requireHeadRef(space);
  const unplannable: UnplannableExtensionSpace = {
    spaceId: error.spaceId,
    fromHash: context.signatureRows.get(error.spaceId)?.storageHash ?? EMPTY_CONTRACT_HASH,
    targetHash: headRef.hash,
    command: context.action === 'dbInit' ? 'db init' : 'db update',
    invocation: context.invocation,
  };
  if (error.kind === 'extensionPathUnreachable') {
    return errorExtensionPathUnreachable(unplannable);
  }
  return errorExtensionNoInvariantPath({
    ...unplannable,
    path: noInvariantPathOf({
      spaceId: error.spaceId,
      graph: space.graph(),
      fromHash: unplannable.fromHash,
      targetHash: unplannable.targetHash,
      required: headRef.invariants.filter(
        (id) => !context.signatureRows.get(error.spaceId)?.invariants.includes(id),
      ),
    }),
  });
}
