import { existsSync } from 'node:fs';
import {
  APP_SPACE_ID,
  type MigrationPlannerConflict,
  type MigrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { join } from 'pathe';
import type { RunnerFailureFacts } from '../control-api/types';
import type { CliStructuredError } from './cli-errors';
import { ActionableCliError, errorMigrationPlanningFailed } from './cli-errors';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';
import { plannerConflictCode } from './planner-conflict-code';
import { type CliInvocation, cliCommand } from './printed-command';
import { adviceText, type RunnerAdvice } from './runner-advice';
import {
  dbInitRowsWithoutValueAdvice,
  refusedForDatabaseCapabilities,
} from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';

/**
 * A file in `cwd` that does not exist, for the printed `contract infer` to write, so it replaces nothing. It does not end in `.prisma`, so a contract source that is a pattern of `.prisma` files does not take it in.
 */
function newInferredContractFile(cwd: string): string {
  let file = 'database-contract.psl';
  for (let next = 2; existsSync(join(cwd, file)); next += 1) {
    file = `database-contract-${next}.psl`;
  }
  return file;
}

/** What the advice of a failed `db init` depends on. */
export interface DbInitFailureContext {
  readonly invocation: CliInvocation;
  /** Whether `contract infer` can write a contract from this database. */
  readonly canInferContract: boolean;
}

/**
 * The way out when the contract and the database conflict: `db init` sets up a new database or adopts an existing one, and changes nothing that is there, so the contract is what gives way.
 */
function matchDatabaseAdvice(changeContract: string, context: DbInitFailureContext): RunnerAdvice {
  const { invocation, canInferContract } = context;
  const emit = cliCommand(invocation, 'contract emit');
  const rerun = cliCommand(invocation, 'db init', invocation.rerunArgs ?? []);
  const inferredFile = newInferredContractFile(invocation.cwd);
  return [
    editFileAction(`${changeContract}; then run \`${emit}\`; then run \`${rerun}\` again`),
    ...(canInferContract
      ? [
          runCommandAction(
            `To see what the database has, write a contract from it to ${inferredFile}, and copy from there what your contract source needs to match`,
            cliCommand(invocation, 'contract infer', ['--output', inferredFile]),
          ),
        ]
      : []),
  ];
}

/** Whether the planner refused because the database holds something the contract does not match. */
function isDatabaseConflict(conflict: MigrationPlannerConflict): boolean {
  return (
    conflict.refusedOperationClass !== undefined ||
    conflict.kind === 'MIGRATION.CHANGE_CANNOT_BE_PLANNED'
  );
}

/** `db init`'s planning failure: when the contract conflicts with the database, it says to change the contract. */
export function dbInitPlanningFailedError(
  conflicts: readonly MigrationPlannerConflict[],
  context: DbInitFailureContext & {
    /** The target whose planner refused, as the config names it. */
    readonly targetId: string;
  },
): CliStructuredError {
  for (const { kind } of conflicts) plannerConflictCode(kind, context.targetId, 'refusal');
  const planningFailed = errorMigrationPlanningFailed({ conflicts });
  if (!conflicts.some(isDatabaseConflict)) {
    return planningFailed;
  }
  const ownAdvice = conflicts
    .filter((conflict) => !isDatabaseConflict(conflict))
    .flatMap(({ why }) => (why === undefined ? [] : [why]))
    .join('\n');
  const advice = matchDatabaseAdvice(
    `\`db init\` only adds what the database lacks. Change the contract source to match what the database has or allows for each ${ownAdvice === '' ? '' : 'other '}conflict listed`,
    context,
  );
  return new ActionableCliError(planningFailed.code, planningFailed.message, {
    why: planningFailed.why,
    fix: ownAdvice === '' ? adviceText(advice) : `${ownAdvice}\n${adviceText(advice)}`,
    nextActions: ownAdvice === '' ? advice : [chooseAction(ownAdvice), ...advice],
    ...ifDefined('meta', planningFailed.meta),
    ...ifDefined('docsUrl', planningFailed.docsUrl),
  });
}

/** The way out when the run stops in an extension's contract space, whose contract is not the user's to change. */
function extensionSpaceAdvice(spaceId: string, invocation: CliInvocation): RunnerAdvice {
  const rerun = cliCommand(invocation, 'db init', invocation.rerunArgs ?? []);
  return [
    chooseAction(
      `Contract space "${spaceId}" comes with an extension, so a change to your own contract does not help. Resolve what the message names; then run \`${rerun}\` again. If the extension's contract conflicts with the database, or its migrations do more than add, install another version of the extension; then run \`${cliCommand(invocation, 'contract emit')}\` before that`,
    ),
  ];
}

/** A failed `db init` apply as the CLI reports it. */
export function dbInitRunnerFailureError(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  context: DbInitFailureContext,
): CliStructuredError {
  const { invocation } = context;
  const { failingSpace = APP_SPACE_ID } = failure.meta;
  const rerun = cliCommand(invocation, 'db init', invocation.rerunArgs ?? []);
  const advice = refusedForDatabaseCapabilities(failure)
    ? []
    : failure.code === 'MIGRATION.CONCURRENT_CHANGE'
      ? [runCommandAction(`Run \`${rerun}\` again, which checks the database anew`, rerun)]
      : failingSpace !== APP_SPACE_ID
        ? extensionSpaceAdvice(failingSpace, invocation)
        : facts.rowsWithoutValue !== undefined
          ? dbInitRowsWithoutValueAdvice(facts.rowsWithoutValue, invocation)
          : schemaCheckIssues(failure) !== undefined
            ? matchDatabaseAdvice(
                'Change the contract source to match what the database has or allows for each issue listed',
                context,
              )
            : facts.failedPrecheck !== undefined
              ? matchDatabaseAdvice(
                  'The database already has something that the check named does not allow. Change the contract source so that it does not need it, such as by giving an index another name',
                  context,
                )
              : matchDatabaseAdvice(
                  'If the contract conflicts with what the database has, change the contract source to match the database',
                  context,
                );
  return runnerFailureError(failure, advice, facts);
}
