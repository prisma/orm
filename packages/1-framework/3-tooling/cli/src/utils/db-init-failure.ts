import {
  APP_SPACE_ID,
  type MigrationPlannerConflict,
  type MigrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@prisma/cli-engine/protocol';
import type { RunnerFailureFacts } from '../control-api/types';
import type { CliStructuredError } from './cli-errors';
import { ActionableCliError, errorMigrationPlanningFailed } from './cli-errors';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';
import { plannerConflictCode } from './planner-conflict-code';
import { type CliInvocation, cliCommand } from './printed-command';
import { type RunnerAdvice, stepsText } from './runner-advice';
import { refusedForDatabaseCapabilities } from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';

/** What the advice of a failed `db init` depends on. */
export interface DbInitFailureContext {
  readonly invocation: CliInvocation;
  /** Whether the family has `contract infer`. Its target can still refuse it, which the step says. */
  readonly familyInfersContract: boolean;
  /** Whether the database has a signature of the application. `db init` sets up or adopts a database, and a signed one is past that. */
  readonly applicationSigned: boolean;
  /** Whether the project has migrations or a `db` ref. In a project with neither, the first `db sign` has to move the ref (POS-94614). */
  readonly hasMigrationsOrDbRef: boolean;
}

/** Where the printed `contract infer` writes. Without `--output` it would aim at the contract source. A name that ends in `.prisma` would be read by a contract source that is a pattern of such files. */
const INFERRED_CONTRACT_FILE = 'database-contract.psl';

function rerunDbInit(invocation: CliInvocation): string {
  return cliCommand(invocation, 'db init', [
    ...(invocation.rerunArgs ?? []),
    ...(invocation.dryRun === true ? ['--dry-run'] : []),
  ]);
}

/** `db sign` moves the `db` ref also with `--db` and in CI, where `db init` moves none. A database beside the development database must not move it (POS-94614). */
function signStep({ invocation, hasMigrationsOrDbRef }: DbInitFailureContext): NextAction {
  const refFlags = invocation.rerunArgs ?? [];
  const refNote =
    refFlags.length === 0 && hasMigrationsOrDbRef
      ? '. If this is not your development database, add --no-advance-ref, so that the next migration plan still starts at the contract of that one'
      : '';
  return runCommandAction(
    `If the emitted contract only describes what the database already has, sign the database, which records the contract there and changes nothing in the schema or the data. If this finds a difference, change the contract source again, and not the database${refNote}`,
    cliCommand(invocation, 'db sign', refFlags),
  );
}

/** The steps when the contract and the database conflict: `db init` keeps what the database has, so the contract gives way (POS-81675). After a dry run no step writes. */
function matchDatabaseAdvice(
  changeContract: readonly NextAction[],
  context: DbInitFailureContext,
): RunnerAdvice {
  const { invocation, familyInfersContract } = context;
  const dryRun = invocation.dryRun === true;
  return [
    ...changeContract,
    ...(familyInfersContract
      ? [
          runCommandAction(
            `To see what the database has, let Prisma write it to ${INFERRED_CONTRACT_FILE}, and copy what you need from there into your contract source. Prisma does not read this file. If Prisma cannot do this for your database, the command says so and writes nothing`,
            cliCommand(invocation, 'contract infer', ['--output', INFERRED_CONTRACT_FILE]),
          ),
        ]
      : []),
    runCommandAction(
      'Once the contract source is changed, emit the contract',
      cliCommand(invocation, 'contract emit'),
    ),
    ...(dryRun ? [] : [signStep(context)]),
    runCommandAction(
      dryRun
        ? 'Once the changed contract is emitted, look again at what `db init` would do'
        : 'If the emitted contract also declares something new that Prisma should create, run `db init` again',
      rerunDbInit(invocation),
    ),
  ];
}

/** The one step on a database that the application has signed, until `db init` refuses it with advice of its own (TML-4676). */
function signedDatabaseAdvice(invocation: CliInvocation): RunnerAdvice {
  return [
    runCommandAction(
      'The database already has a contract signature, so `db init` is not the command for it. See how it differs from the contract, which changes nothing',
      cliCommand(invocation, 'db verify'),
    ),
  ];
}

function otherCauseStep(invocation: CliInvocation): NextAction {
  return runCommandAction(
    'If something else stopped `db init`, such as a missing privilege or a lost connection, resolve that, and then run it again',
    rerunDbInit(invocation),
  );
}

/** Whether the planner refused because `db init` would have to do more than add. */
function asksForMoreThanAdding({ refusedOperationClass, kind }: MigrationPlannerConflict): boolean {
  return refusedOperationClass !== undefined || kind === 'MIGRATION.CHANGE_CANNOT_BE_PLANNED';
}

/** A planner writes the `why` of such a conflict for every command that plans, and it can advise a migration or a change to the database. The cause is in the `summary`. */
function withDbInitWhy(conflict: MigrationPlannerConflict): MigrationPlannerConflict {
  if (!asksForMoreThanAdding(conflict)) return conflict;
  return {
    ...conflict,
    why:
      conflict.refusedOperationClass === undefined
        ? 'Prisma cannot make this change. Change the contract source so that it no longer asks for it.'
        : '`db init` only adds what the database lacks, so the contract has to match what the database has.',
  };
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
  const planningFailed = errorMigrationPlanningFailed({ conflicts: conflicts.map(withDbInitWhy) });
  if (!conflicts.some(asksForMoreThanAdding)) return planningFailed;
  const steps = context.applicationSigned
    ? signedDatabaseAdvice(context.invocation)
    : matchDatabaseAdvice(
        [
          editFileAction(
            'Change the contract source for each conflict that this error lists: match what the database has, and leave out what Prisma cannot create',
          ),
        ],
        context,
      );
  return new ActionableCliError(planningFailed.code, planningFailed.message, {
    why: planningFailed.why,
    fix: stepsText(steps),
    nextActions: steps,
    ...ifDefined('meta', planningFailed.meta),
    ...ifDefined('docsUrl', planningFailed.docsUrl),
  });
}

/** The way out when the run stops in an extension's contract space, whose contract is not the user's to change. */
function extensionAdvice(
  { code }: MigrationRunnerFailure,
  spaceId: string,
  invocation: CliInvocation,
): RunnerAdvice {
  if (code === 'MIGRATION.POLICY_VIOLATION') {
    return [
      runCommandAction(
        `A migration of the extension with contract space "${spaceId}" does more than add, so \`db init\` cannot run it. If the database is empty and the project has migrations, run \`db migrate\`, which runs those of the extension and of the project. Otherwise stop here`,
        cliCommand(invocation, 'db migrate'),
      ),
    ];
  }
  return [
    chooseAction(
      `If the contract of the extension with contract space "${spaceId}" conflicts with what the database has, install another version of the extension`,
    ),
    otherCauseStep(invocation),
    runCommandAction(
      'Once another version of the extension is installed, emit the contract',
      cliCommand(invocation, 'contract emit'),
    ),
    runCommandAction(
      'Once the contract is emitted with that version, run `db init` again',
      rerunDbInit(invocation),
    ),
  ];
}

/** What to do about a run that stopped in the application's contract space, before the contract is emitted again. */
function changeAfterFailedRun(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  invocation: CliInvocation,
): readonly NextAction[] {
  if (facts.rowsWithoutValue !== undefined) {
    const field = facts.rowsWithoutValue[0]?.field;
    return [
      editFileAction(
        `Make ${field === undefined ? 'the field' : `field "${field}"`} optional in the contract source, because existing rows have no value for it`,
      ),
    ];
  }
  if (schemaCheckIssues(failure) !== undefined) {
    return [
      editFileAction(
        'Change the contract source for each issue that this error lists, so that it matches what the database has',
      ),
    ];
  }
  if (facts.failedPrecheck !== undefined) {
    return [
      editFileAction(
        'The database already has something that this contract collides with, such as an index of the same name. Change the contract source so that it matches what the database has, or uses another name',
      ),
    ];
  }
  return [
    editFileAction(
      'If the database refused the change because of what it has, such as equal values where the contract allows each only once, take that out of the contract source',
    ),
    otherCauseStep(invocation),
  ];
}

/** A failed `db init` apply as the CLI reports it. */
export function dbInitRunnerFailureError(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  context: DbInitFailureContext,
): CliStructuredError {
  const { invocation, applicationSigned } = context;
  const { failingSpace = APP_SPACE_ID } = failure.meta;
  const advice = (): RunnerAdvice => {
    if (refusedForDatabaseCapabilities(failure)) return [];
    if (failure.code === 'MIGRATION.CONCURRENT_CHANGE') {
      const rerun = rerunDbInit(invocation);
      return [runCommandAction(`Run \`${rerun}\` again, which checks the database anew`, rerun)];
    }
    if (failingSpace !== APP_SPACE_ID) return extensionAdvice(failure, failingSpace, invocation);
    if (applicationSigned) return signedDatabaseAdvice(invocation);
    return matchDatabaseAdvice(changeAfterFailedRun(failure, facts, invocation), context);
  };
  return runnerFailureError(failure, advice(), facts, stepsText);
}
