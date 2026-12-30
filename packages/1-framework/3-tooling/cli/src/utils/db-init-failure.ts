import { existsSync } from 'node:fs';
import {
  APP_SPACE_ID,
  type MigrationPlannerConflict,
  type MigrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { join } from 'pathe';
import type { RowsWithoutValueReport, RunnerFailureFacts } from '../control-api/types';
import type { CliStructuredError } from './cli-errors';
import { ActionableCliError, errorMigrationPlanningFailed } from './cli-errors';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';
import { plannerConflictCode } from './planner-conflict-code';
import { type CliInvocation, cliCommand } from './printed-command';
import { type RunnerAdvice, stepsText } from './runner-advice';
import { refusedForDatabaseCapabilities } from './runner-failure-advice';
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

/** The commands that follow a change to the contract source. Each step names what has to be done before it, since it may be read alone. */
function afterContractChange(invocation: CliInvocation, contractChanged: string): RunnerAdvice {
  return [
    runCommandAction(
      `Once ${contractChanged}, emit the contract`,
      cliCommand(invocation, 'contract emit'),
    ),
    runCommandAction(
      'Once the changed contract is emitted, run `db init` again',
      cliCommand(invocation, 'db init', invocation.rerunArgs ?? []),
    ),
  ];
}

/**
 * The way out when the contract and the database conflict: `db init` sets up a new database or adopts an existing one, and changes nothing that is there, so the contract is what gives way.
 */
function matchDatabaseAdvice(changeContract: string, context: DbInitFailureContext): RunnerAdvice {
  const { invocation, canInferContract } = context;
  const inferredFile = newInferredContractFile(invocation.cwd);
  return [
    editFileAction(changeContract),
    ...(canInferContract
      ? [
          runCommandAction(
            `To see what the database has, write a contract from it to ${inferredFile}, copy from there what your contract source needs to match, and delete ${inferredFile} before you emit the contract`,
            cliCommand(invocation, 'contract infer', ['--output', inferredFile]),
          ),
        ]
      : []),
    ...afterContractChange(invocation, 'the contract source matches the database'),
  ];
}

/** The fields that `reports` name, each once: "field "A"", "fields "A" and "B"", or `unnamed` when none has a name. */
function namedFields(
  reports: readonly RowsWithoutValueReport[],
  unnamed: string,
): { readonly text: string; readonly one: boolean } {
  const names = [...new Set(reports.flatMap(({ field }) => field ?? []))].map(
    (field) => `"${field}"`,
  );
  if (names.length === 0) return { text: unnamed, one: true };
  return names.length === 1
    ? { text: `field ${names[0]}`, one: true }
    : { text: `fields ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`, one: false };
}

/** The way out of rows without a value: the rows are the database's, so the contract lets them lack one. It cannot make a discriminator optional, so it leaves that out together with the variants. */
function rowsWithoutValueAdvice(
  reports: readonly RowsWithoutValueReport[],
  invocation: CliInvocation,
): RunnerAdvice {
  const discriminators = reports.filter(({ discriminator }) => discriminator);
  const others = reports.filter(({ discriminator }) => !discriminator);
  const optional = namedFields(others, 'the field');
  const left = namedFields(discriminators, 'the discriminator field');
  const changed =
    discriminators.length === 0
      ? `${optional.text} ${optional.one ? 'is' : 'are'} optional in the contract source`
      : 'the contract source requires no value that existing rows lack';
  return [
    ...(others.length === 0
      ? []
      : [editFileAction(`Make ${optional.text} optional in the contract source`)]),
    ...(discriminators.length === 0
      ? []
      : [
          editFileAction(
            `Take ${left.text} and the variants that ${left.one ? 'it tells' : 'they tell'} apart out of the contract source, because a discriminator cannot be optional and existing rows have no value for it`,
          ),
        ]),
    ...afterContractChange(invocation, changed),
  ];
}

/** Whether the planner refused because the database holds something the contract does not match. */
function isDatabaseConflict(conflict: MigrationPlannerConflict): boolean {
  return (
    conflict.refusedOperationClass !== undefined ||
    conflict.kind === 'MIGRATION.CHANGE_CANNOT_BE_PLANNED'
  );
}

const MATCH_THE_DATABASE =
  '`db init` only adds what the database lacks, so the contract has to match what the database has.';

/** A conflict with the database as `db init` reports it. A planner writes its `why` for every command that plans, so that text can advise what `db init` does not: a migration, or a change to the database. The cause is in the `summary`. */
function withDbInitWhy(conflict: MigrationPlannerConflict): MigrationPlannerConflict {
  return { ...conflict, why: MATCH_THE_DATABASE };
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
  const planningFailed = errorMigrationPlanningFailed({
    conflicts: conflicts.map((conflict) =>
      isDatabaseConflict(conflict) ? withDbInitWhy(conflict) : conflict,
    ),
  });
  const ownAdvice = conflicts
    .filter((conflict) => !isDatabaseConflict(conflict))
    .flatMap(({ why }) => (why === undefined ? [] : [why]));
  const matchDatabase = conflicts.some(isDatabaseConflict)
    ? matchDatabaseAdvice(
        '`db init` only adds what the database lacks. Change the contract source to match what the database has or allows, wherever the two conflict, such as in the type of a field or the name of an index',
        context,
      )
    : [];
  if (ownAdvice.length === 0 && matchDatabase.length === 0) return planningFailed;
  return new ActionableCliError(planningFailed.code, planningFailed.message, {
    why: planningFailed.why,
    fix: [...ownAdvice, ...(matchDatabase.length === 0 ? [] : [stepsText(matchDatabase)])].join(
      '\n',
    ),
    nextActions: [...ownAdvice.map(chooseAction), ...matchDatabase],
    ...ifDefined('meta', planningFailed.meta),
    ...ifDefined('docsUrl', planningFailed.docsUrl),
  });
}

/** The way out when the run stops in an extension's contract space, whose contract is not the user's to change. */
function extensionSpaceAdvice(spaceId: string, invocation: CliInvocation): RunnerAdvice {
  return [
    chooseAction(
      `Contract space "${spaceId}" comes with an extension, so a change to your own contract does not help. If the extension's contract conflicts with the database, or its migrations do more than add, install another version of the extension`,
    ),
    runCommandAction(
      'If something else stopped it, such as a privilege that the role lacks, resolve that, and then run `db init` again',
      cliCommand(invocation, 'db init', invocation.rerunArgs ?? []),
    ),
    ...afterContractChange(
      invocation,
      `another version of the extension of contract space "${spaceId}" is installed`,
    ),
  ];
}

/** A failed `db init` apply as the CLI reports it, always with the CLI's advice: on a conflict the contract gives way and not the database, and a runner that gives a failure steps of its own does not know which command runs it. */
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
          ? rowsWithoutValueAdvice(facts.rowsWithoutValue, invocation)
          : schemaCheckIssues(failure) !== undefined
            ? matchDatabaseAdvice(
                'Change the contract source to match what the database has or allows, wherever the two differ',
                context,
              )
            : facts.failedPrecheck !== undefined
              ? matchDatabaseAdvice(
                  'The database already has something that a change for this contract would collide with, such as an index or another object of the same name. Change the contract source so that nothing collides, such as by giving it another name there',
                  context,
                )
              : matchDatabaseAdvice(
                  'If the contract conflicts with what the database has, change the contract source to match the database',
                  context,
                );
  return runnerFailureError(failure, advice, facts, {
    keepOwnSteps: false,
    adviceProse: stepsText,
  });
}
