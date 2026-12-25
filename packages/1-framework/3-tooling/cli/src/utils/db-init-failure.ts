import type {
  MigrationOperationClass,
  MigrationPlannerConflict,
  MigrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { DB_UPDATE_POLICY } from '../control-api/operations/db-update-policy';
import type { MigrationPlanArgument } from '../control-api/operations/plan-arguments';
import type { RunnerFailureFacts } from '../control-api/types';
import type { CliStructuredError } from './cli-errors';
import { ActionableCliError, errorMigrationPlanningFailed } from './cli-errors';
import { dbInitFailedPrecheckAdvice } from './failed-precheck-advice';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';
import { plannerConflictCode } from './planner-conflict-code';
import {
  type CliInvocation,
  cliCommand,
  planAction,
  printedPlan,
  quotedPlan,
} from './printed-command';
import {
  dbInitRowsWithoutValueAdvice,
  refusedForDatabaseCapabilities,
} from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';

function dbInitAdditiveOnlyFix(dbUpdate: string, dryRun: string, emit: string): string {
  return `\`db init\` applies only additive changes. \`${dbUpdate}\` also applies widening and destructive ones, and drops the other objects it finds that no contract declares, such as indexes. It asks before it loses data, which you answer with \`--delete\` or \`--rename\`, unless the database permits the loss, but it does not ask before it drops an index. So run \`${dryRun}\` first, which lists every change, declare in your contract what you want to keep, run \`${emit}\`, and then run \`${dbUpdate}\`.`;
}

const DB_INIT_NEEDS_MIGRATION =
  '`db init` applies only additive changes, and `db update` does not apply data operations.';

/** Where the refused `db init` would plan its migration from, and how the CLI was run. */
interface DbInitPlanContext {
  readonly migrationPlanOrigin: MigrationPlanArgument;
  readonly invocation: CliInvocation | undefined;
  /** The target whose planner refused, as the config names it. */
  readonly targetId: string;
}

/**
 * What to do instead of `db init` when its additive-only policy refused operations of the given classes: `db update` when its policy allows all of them, after a dry run, since it does more than what `db init` refused; otherwise a planned migration.
 */
function adviceForRefusedClasses(
  refused: ReadonlySet<MigrationOperationClass>,
  context: DbInitPlanContext,
): {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
} {
  const allowedByDbUpdate: ReadonlySet<MigrationOperationClass> = new Set(
    DB_UPDATE_POLICY.allowedOperationClasses,
  );
  if (![...refused].every((operationClass) => allowedByDbUpdate.has(operationClass))) {
    const plan = printedPlan(context.invocation, { from: context.migrationPlanOrigin }, []);
    if (plan.kind === 'none') {
      return {
        fix: `${DB_INIT_NEEDS_MIGRATION} No migration can be planned for them. ${plan.reason}.`,
        nextActions: [planAction('Plan a migration', plan)],
      };
    }
    return {
      fix: `${DB_INIT_NEEDS_MIGRATION} Plan a migration with ${quotedPlan(plan)}, which can include them, and apply it with \`${cliCommand(context.invocation, 'db migrate')}\`.`,
      nextActions: [
        planAction('Plan a migration, since db update does not apply data operations', plan),
      ],
    };
  }
  const dbUpdate = cliCommand(context.invocation, 'db update');
  const dryRun = cliCommand(context.invocation, 'db update', ['--dry-run']);
  const emit = cliCommand(context.invocation, 'contract emit');
  return {
    fix: dbInitAdditiveOnlyFix(dbUpdate, dryRun, emit),
    nextActions: [
      runCommandAction(
        'See everything db update would change: it also drops other objects no contract declares, and it drops an index without asking',
        dryRun,
      ),
      runCommandAction(
        `Declare in your contract what you want to keep, run \`${emit}\`, then apply the rest`,
        dbUpdate,
      ),
    ],
  };
}

/**
 * `db init`'s planning failure: when its additive-only policy refused operations, it says to use
 * `db update` or a planned migration instead.
 */
export function dbInitPlanningFailedError(
  conflicts: readonly MigrationPlannerConflict[],
  context: DbInitPlanContext,
): CliStructuredError {
  for (const { kind } of conflicts) plannerConflictCode(kind, context.targetId, 'refusal');
  const planningFailed = errorMigrationPlanningFailed({ conflicts });
  const refused = new Set(
    conflicts.flatMap((conflict) =>
      conflict.refusedOperationClass === undefined ? [] : [conflict.refusedOperationClass],
    ),
  );
  if (refused.size === 0) {
    return planningFailed;
  }
  const { fix, nextActions } = adviceForRefusedClasses(refused, context);
  return new ActionableCliError(planningFailed.code, planningFailed.message, {
    why: planningFailed.why,
    fix,
    nextActions,
    ...ifDefined('meta', planningFailed.meta),
    ...ifDefined('docsUrl', planningFailed.docsUrl),
  });
}

/** A failed `db init` apply as the CLI reports it. */
export function dbInitRunnerFailureError(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  invocation: CliInvocation,
): CliStructuredError {
  const rerun = cliCommand(invocation, 'db init', invocation.rerunArgs ?? []);
  const advice = refusedForDatabaseCapabilities(failure)
    ? []
    : failure.code === 'MIGRATION.CONCURRENT_CHANGE'
      ? [runCommandAction(`Run \`${rerun}\` again, which checks the database anew`, rerun)]
      : facts.rowsWithoutValue !== undefined
        ? dbInitRowsWithoutValueAdvice(facts.rowsWithoutValue, invocation)
        : schemaCheckIssues(failure) !== undefined
          ? [
              editFileAction(
                `Change the contract source to resolve the issues listed, re-run \`${cliCommand(invocation, 'contract emit')}\`, then re-run \`${rerun}\``,
              ),
            ]
          : facts.failedPrecheck !== undefined
            ? dbInitFailedPrecheckAdvice(invocation)
            : [
                chooseAction(
                  `Fix the schema mismatch (db init is additive-only), or bring the database to the contract with \`${cliCommand(invocation, 'db update')}\`, which moves the database without a reset. It also drops other objects no contract declares, asks before it loses data unless the database permits it, and drops an index without asking, so look at \`${cliCommand(invocation, 'db update', ['--dry-run'])}\` first`,
                ),
              ];
  return runnerFailureError(failure, advice, facts);
}
