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
import {
  insteadOfDbInit,
  KEEP_NEEDED_DATA,
  SIGNED_WITH_ANOTHER_CONTRACT,
  type SignatureState,
} from './first-contract';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';
import { plannerConflictCode } from './planner-conflict-code';
import { type CliInvocation, cliCommand } from './printed-command';
import { type RunnerAdvice, stepsText } from './runner-advice';
import { refusedForDatabaseCapabilities } from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';

export interface DbInitFailureContext {
  readonly invocation: CliInvocation;
  /** Whether the family has `contract infer`. Its target can still refuse it, which the step says. */
  readonly familyInfersContract: boolean;
  /** What the application's signature said before the run. */
  readonly signatureState: SignatureState;
  /** Whether the project has migrations or a `db` ref. In a project with neither, the command that signs the first database has to create that ref, where the next `migration plan` starts (POS-94614). */
  readonly hasMigrationsOrDbRef: boolean;
}

/** Where the printed `contract infer` writes. Without `--output` it would aim at the contract source. The name does not end in `.prisma`, because a config whose contract source is a glob of such files would read it, too. */
const INFERRED_CONTRACT_FILE = 'database-contract.psl';

function dbInitRerun(invocation: CliInvocation, refFlags = invocation.rerunArgs ?? []): string {
  return cliCommand(invocation, 'db init', [
    ...refFlags,
    ...(invocation.dryRun === true ? ['--dry-run'] : []),
  ]);
}

/** With `--db` and in CI, `db init` moves no ref. In a project that has neither migrations nor a `db` ref, the next `migration plan` would then start from an empty database and create everything again. */
function dbInitRerunWithRef({
  invocation,
  signatureState,
  hasMigrationsOrDbRef,
}: DbInitFailureContext): string {
  const { rerunArgs = [], refToAdvance } = invocation;
  const leavesNoRef =
    signatureState === 'first-contract' &&
    !hasMigrationsOrDbRef &&
    rerunArgs.length === 0 &&
    refToAdvance === undefined;
  return dbInitRerun(invocation, leavesNoRef ? ['--advance-ref', 'db'] : rerunArgs);
}

/** `db sign` moves the `db` ref also with `--db` and in CI, where `db init` moves none. The ref stands for the development database, so signing another one must leave it alone (POS-94614). */
function signStep({ invocation, hasMigrationsOrDbRef }: DbInitFailureContext): NextAction {
  const refFlags = invocation.rerunArgs ?? [];
  const refNote =
    refFlags.length === 0 && hasMigrationsOrDbRef
      ? '. If this is not your development database, add --no-advance-ref'
      : '';
  return runCommandAction(
    `If the emitted contract only describes what the database already has, sign the database, which records the contract there and changes nothing in the schema or the data. If this finds a difference, change the contract source again, and not the database${refNote}`,
    cliCommand(invocation, 'db sign', refFlags),
  );
}

/** The steps when the first contract and the database conflict: `db init` keeps what the database has, so the contract gives way (POS-81675). After a dry run no step writes to the database. */
function changeContractAdvice(
  changeContract: NextAction,
  context: DbInitFailureContext,
): RunnerAdvice {
  const { invocation, familyInfersContract } = context;
  const dryRun = invocation.dryRun === true;
  return [
    changeContract,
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
      dbInitRerunWithRef(context),
    ),
  ];
}

/** Somebody changed the database after it had been signed with this contract. Only the user knows whether that was meant. */
function databaseChangedSinceSignedAdvice(invocation: CliInvocation): RunnerAdvice {
  return [
    runCommandAction(
      'The database is signed with this contract, but it has changed since. Look at what differs: the command only reads. If the change was meant, change the contract source to match it, emit the contract and run `db sign`. Otherwise, undo the change in the database',
      cliCommand(invocation, 'db verify'),
    ),
  ];
}

/** The same for every failure: the user changed the contract on purpose, so neither undoing that nor `db init` again is the way. */
function anotherContractAdvice(invocation: CliInvocation): RunnerAdvice {
  return [
    chooseAction(
      `${SIGNED_WITH_ANOTHER_CONTRACT}. ${insteadOfDbInit(invocation)} ${KEEP_NEEDED_DATA}`,
    ),
  ];
}

/** What fails here is mostly data or the connection, so neither a contract written from the database nor a signature would help. */
function unknownFailureAdvice(context: DbInitFailureContext): RunnerAdvice {
  return [
    chooseAction(
      context.signatureState === 'first-contract'
        ? 'Read what stopped the run in the message above. If something that the database already has breaks a rule of the contract, such as duplicates in a field that the contract makes unique, take that rule out of the contract source and emit the contract. Otherwise, resolve the cause'
        : 'Read what stopped the run in the message above, and resolve it',
    ),
    runCommandAction('Then run `db init` again', dbInitRerunWithRef(context)),
  ];
}

/** Whether the planner refused because `db init` would have to do more than add. */
function asksForMoreThanAdding({ refusedOperationClass, kind }: MigrationPlannerConflict): boolean {
  return refusedOperationClass !== undefined || kind === 'MIGRATION.CHANGE_CANNOT_BE_PLANNED';
}

function dbInitWhy(
  { refusedOperationClass }: MigrationPlannerConflict,
  signatureState: SignatureState,
): string {
  const contractGivesWay = signatureState === 'first-contract';
  if (refusedOperationClass === undefined) {
    return contractGivesWay
      ? 'Prisma cannot make this change. Change the contract source so that it no longer asks for it.'
      : 'Prisma cannot make this change.';
  }
  return contractGivesWay
    ? '`db init` creates what is missing and never changes what already exists, so the contract has to match what the database has.'
    : '`db init` creates what is missing and never changes what already exists.';
}

/** Replaces the `why` of a conflict that `db init` can't resolve by adding. The planner writes it for every command that plans, so it can advise a migration or a change to the database. The cause stays in the `summary`. */
function withDbInitWhy(
  conflict: MigrationPlannerConflict,
  signatureState: SignatureState,
): MigrationPlannerConflict {
  return asksForMoreThanAdding(conflict)
    ? { ...conflict, why: dbInitWhy(conflict, signatureState) }
    : conflict;
}

/** The advice when the planner refuses, or `undefined` when there is nothing to add to the `why` of each conflict. */
function refusedPlanAdvice(
  conflicts: readonly MigrationPlannerConflict[],
  context: DbInitFailureContext,
): RunnerAdvice | undefined {
  const { invocation, signatureState } = context;
  if (signatureState === 'signed-with-another-contract') return anotherContractAdvice(invocation);
  if (!conflicts.some(asksForMoreThanAdding)) return undefined;
  if (signatureState === 'signed-with-this-contract')
    return databaseChangedSinceSignedAdvice(invocation);
  return changeContractAdvice(
    editFileAction(
      'Change the contract source for each conflict that this error lists: match what the database has, and leave out what Prisma cannot create',
    ),
    context,
  );
}

export function dbInitPlanningFailedError(
  conflicts: readonly MigrationPlannerConflict[],
  context: DbInitFailureContext & {
    /** The target whose planner refused, as the config names it. */
    readonly targetId: string;
  },
): CliStructuredError {
  for (const { kind } of conflicts) plannerConflictCode(kind, context.targetId, 'refusal');
  const planningFailed = errorMigrationPlanningFailed({
    conflicts: conflicts.map((conflict) => withDbInitWhy(conflict, context.signatureState)),
  });
  const advice = refusedPlanAdvice(conflicts, context);
  if (advice === undefined) return planningFailed;
  return new ActionableCliError(planningFailed.code, planningFailed.message, {
    why: planningFailed.why,
    fix: stepsText(advice),
    nextActions: advice,
    ...ifDefined('meta', planningFailed.meta),
    ...ifDefined('docsUrl', planningFailed.docsUrl),
  });
}

/** The way out when the run stops in an extension's contract space, whose contract is not the user's to change. */
function extensionAdvice(
  { code }: MigrationRunnerFailure,
  spaceId: string,
  context: DbInitFailureContext,
): RunnerAdvice {
  const { invocation } = context;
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
    runCommandAction(
      'If something else stopped `db init`, such as a missing privilege or a lost connection, resolve that, and then run it again',
      dbInitRerunWithRef(context),
    ),
    runCommandAction(
      'Once another version of the extension is installed, emit the contract',
      cliCommand(invocation, 'contract emit'),
    ),
    runCommandAction(
      'Once the contract is emitted with that version, run `db init` again',
      dbInitRerunWithRef(context),
    ),
  ];
}

/** What to change in the contract source when a run stopped at a conflict, or `undefined` when nothing says that it was one. */
function contractEditAfterFailedRun(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
): NextAction | undefined {
  if (facts.rowsWithoutValue !== undefined) {
    const field = facts.rowsWithoutValue[0]?.field;
    return editFileAction(
      `Make ${field === undefined ? 'the field' : `field "${field}"`} optional in the contract source, because existing rows have no value for it. You can make it required afterwards, by a migration, once every row has a value`,
    );
  }
  if (schemaCheckIssues(failure) !== undefined) {
    return editFileAction(
      'Change the contract source for each issue that this error lists, so that it matches what the database has',
    );
  }
  if (facts.failedPrecheck !== undefined) {
    return editFileAction(
      'The database already has something that this contract collides with, such as an index of the same name. Change the contract source so that it matches what the database has, or uses another name',
    );
  }
  return undefined;
}

function failedRunAdvice(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  context: DbInitFailureContext,
): RunnerAdvice {
  const { invocation, signatureState } = context;
  if (signatureState === 'signed-with-another-contract') return anotherContractAdvice(invocation);
  if (refusedForDatabaseCapabilities(failure)) return [];
  if (failure.code === 'MIGRATION.CONCURRENT_CHANGE') {
    const rerun = dbInitRerun(invocation);
    return [runCommandAction(`Run \`${rerun}\` again, which checks the database anew`, rerun)];
  }
  const { failingSpace = APP_SPACE_ID } = failure.meta;
  if (failingSpace !== APP_SPACE_ID) return extensionAdvice(failure, failingSpace, context);
  const changeContract = contractEditAfterFailedRun(failure, facts);
  if (changeContract === undefined) return unknownFailureAdvice(context);
  return signatureState === 'signed-with-this-contract'
    ? databaseChangedSinceSignedAdvice(invocation)
    : changeContractAdvice(changeContract, context);
}

/** A failed `db init` apply as the CLI reports it. */
export function dbInitRunnerFailureError(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  context: DbInitFailureContext,
): CliStructuredError {
  return runnerFailureError(failure, failedRunAdvice(failure, facts, context), facts, stepsText);
}
