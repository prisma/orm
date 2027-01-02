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
  DB_UPDATE_DROPS_UNDECLARED,
  dbInitRowsWithoutValueAdvice,
  refusedForDatabaseCapabilities,
} from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';

function dbInitAdditiveOnlyFix(dbUpdate: string, dbUpdateDryRun: string): string {
  return `\`db init\` applies only additive changes. Look first at what \`${dbUpdateDryRun}\` lists, because ${DB_UPDATE_DROPS_UNDECLARED}. If it drops nothing you need, run \`${dbUpdate}\`, which also applies widening and destructive ones once you answer what each operation that would lose data means, with \`--delete\` or \`--rename\`.`;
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
 * What to do instead of `db init` when its additive-only policy refused operations of the given classes: `db update` when its policy allows all of them, otherwise a planned migration.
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
  const dbUpdateDryRun = cliCommand(context.invocation, 'db update', ['--dry-run']);
  return {
    fix: dbInitAdditiveOnlyFix(dbUpdate, dbUpdateDryRun),
    nextActions: [
      runCommandAction(
        `Look first at what db update would do: ${DB_UPDATE_DROPS_UNDECLARED}`,
        dbUpdateDryRun,
      ),
      runCommandAction(
        refused.has('destructive')
          ? 'If it drops nothing you need, apply the change with db update, which asks what each operation that would lose data means'
          : 'If it drops nothing you need, apply the change with db update',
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
                  `Fix the schema mismatch (db init is additive-only), or let db update bring the database to the contract without a reset. Look first at what \`${cliCommand(invocation, 'db update', ['--dry-run'])}\` lists, because ${DB_UPDATE_DROPS_UNDECLARED}. If it drops nothing you need, run \`${cliCommand(invocation, 'db update')}\``,
                ),
              ];
  return runnerFailureError(failure, advice, facts);
}
