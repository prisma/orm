import type {
  BlockingObject,
  MigrationRunnerFailure,
} from '@internal/framework-components/control';
import type { FutureCase } from '@internal/utils/types';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { basename, join } from 'pathe';
import type {
  MigrationPlanArgument,
  MigrationPlanArguments,
} from '../control-api/operations/plan-arguments';
import { statementFlag } from '../control-api/statements/statement-flag';
import type {
  FailedTypeChangeReport,
  RowsFailingCheckReport,
  RowsHoldingValueReport,
  RowsWithoutValueReport,
  RunnerFailureFacts,
} from '../control-api/types';
import { migrateFailedPrecheckAdvice } from './failed-precheck-advice';
import { chooseAction, editFileAction } from './next-actions';
import {
  afterRunToEmitted,
  type CliInvocation,
  CONTRACT_PLACEHOLDER,
  cliCommand,
  dbMigrateRerun,
  dbMigrateToEmitted,
  dbMigrateToRef,
  dbUpdateRerun,
  dbUpdateToEmitted,
  type PrintedPlan,
  type PrintedWayToTarget,
  printedNewMigration,
  printedPath,
  printedPlan,
  printedWayToTarget,
  quotedPlan,
  selfEmitCommand,
  withSentences,
  writtenMigrationRunCommand,
} from './printed-command';
import { asAlternatives, type RunnerAdvice } from './runner-advice';
import { schemaCheckIssues } from './schema-check-issues';

/**
 * The written migration of the failed operation: its directory, the contract it starts from, and,
 * when an extension ships it, the extension's contract space.
 */
export interface FailedMigrationOnDisk {
  readonly directory: string;
  /** The `--from` that plans it again once its directory is deleted. */
  readonly replanFrom: MigrationPlanArgument;
  readonly extensionSpaceId?: string;
}

/** What a runner failure says of a type change that failed: who converted the values, and how it failed. */
export function failedTypeChangeText(change: FailedTypeChangeReport): string {
  if (change.by === 'cast') {
    switch (change.reason) {
      case 'noCast':
        return `The database has no cast from the old type of field "${change.field}" to its new type.`;
      case 'value':
        return `A value of field "${change.field}" cannot be converted to its new type by the database's cast.`;
      default:
        return `The database's cast of field "${change.field}" to its new type failed.`;
    }
  }
  if (change.by === 'conversion') {
    switch (change.reason) {
      case 'value':
        return `The conversion of field "${change.field}" failed on a value its new type cannot hold.`;
      case 'invalidResult':
        return `The conversion of field "${change.field}" left a value its new type cannot hold.`;
      case 'expressionError':
        return `The conversion of field "${change.field}" failed with an error in its expression.`;
      default:
        return `The conversion of field "${change.field}" failed.`;
    }
  }
  return `The change of field "${change.field}" to its new type failed.`;
}

function quoted(command: string): string {
  return `\`${command}\``;
}

/** The step after a change of the contract source: commands read the emitted contract, not the source. */
function emitStep(invocation: CliInvocation): string {
  return `run ${quoted(cliCommand(invocation, 'contract emit'))}`;
}

/** The `db migrate` the user ran, as advice that repeats it prints it. */
function dbMigrateAgain(invocation: CliInvocation): string {
  return quoted(dbMigrateRerun(invocation));
}

/** What becomes of the failed run's `--to` when advice applies to the emitted contract, as sentences. */
function afterFailedRun(
  invocation: CliInvocation,
  runs: 'one' | 'several' = 'one',
): readonly string[] {
  return afterRunToEmitted(
    invocation,
    'the failed run',
    dbMigrateRerun(invocation),
    'refSet',
    runs,
  );
}

/**
 * Applying a migration planned after a change of the contract source, which ends at the emitted
 * contract, and what that does to the failed run's `--to`; at the end of its sentence, with no final
 * period.
 */
function applyToEmitted(invocation: CliInvocation): string {
  return withSentences(quoted(dbMigrateToEmitted(invocation)), afterFailedRun(invocation));
}

/**
 * The steps after filling the migration.ts a `migration plan` wrote with no placeholders, after a
 * change of the contract source: run it, which writes its operations, and apply it.
 */
export function runWrittenFile(invocation: CliInvocation, file: string): string {
  return `run ${file} with ${quoted(writtenMigrationRunCommand(invocation))}; then run ${applyToEmitted(invocation)}`;
}

/** The step between filling a planned migration.ts and applying it, which writes its operations. */
const RUN_PLANNED_FILE = 'run that migration.ts with the `node` command `migration plan` prints';

/** The step that puts back the code copied out of a migration before its directory was deleted. */
const ADD_COPIED_CODE = 'add the code you copied to the migration.ts that plan writes';

/** The step before deleting a migration's directory, so the code written in its migration.ts survives. */
function copyCode(directory: string): string {
  return `copy any code you wrote in the migration.ts of \`${directory}\``;
}

/** What advice that plans a migration again says of the statements it was planned with, which the CLI does not store. */
const OTHER_STATEMENTS = 'adding any other statements you planned the migration with';

function backfillFlags(reports: readonly RowsWithoutValueReport[]): readonly string[] {
  return [
    ...new Set(
      reports.flatMap(({ field }) =>
        field === undefined ? [] : [statementFlag({ verb: 'backfill', text: field })],
      ),
    ),
  ];
}

/** The way out of a cast that met a value it cannot cast without changing the migration: change that value, then `rerun`. */
function changeValueAdvice(change: FailedTypeChangeReport, rerun: string): RunnerAdvice {
  return change.by === 'cast' && change.reason === 'value'
    ? [
        chooseAction(
          `Change the value the failure names so the database's cast accepts it, then run ${rerun}`,
        ),
      ]
    : [];
}

type NoPlan = Extract<PrintedWayToTarget, { readonly kind: 'none' | 'at-target' }>;

/** Whether the reason why no migration can be planned itself says what to do: which migrations to apply first, or which one to write by hand. */
function reasonSaysWhatToDo(plan: NoPlan, migrationPlan: MigrationPlanArguments): boolean {
  return (
    (plan.kind === 'none' && plan.applyFirst !== undefined) ||
    migrationPlan.migrationsToTarget?.kind === 'at-target-missing-invariants'
  );
}

/** `ways` with `why` no migration can be planned at the start of the first label, because it is no way out itself. It stands alone when there is no way out. */
function waysWithoutPlan(why: string, ways: RunnerAdvice): RunnerAdvice {
  const [first, ...others] = ways;
  return first === undefined
    ? [chooseAction(why)]
    : asAlternatives([{ ...first, label: `${why}. ${first.label}` }, ...others]);
}

/** The way out of a failed cast for `db update`, which plans and applies in one step. */
export function dbUpdateFailedTypeChangeAdvice(
  change: FailedTypeChangeReport,
  migrationPlan: MigrationPlanArguments,
  invocation: CliInvocation,
): RunnerAdvice {
  const changeValue = changeValueAdvice(change, quoted(dbUpdateRerun(invocation)));
  const plan = printedWayToTarget(invocation, migrationPlan, [
    statementFlag({ verb: 'convert', text: change.field }),
  ]);
  if (plan.kind === 'on-disk') {
    return asAlternatives([
      chooseAction(`${failedTypeChangeText(change)} ${plan.text}`),
      ...changeValue,
    ]);
  }
  if (plan.kind === 'none' || plan.kind === 'at-target') {
    const why = `${failedTypeChangeText(change)} No migration can be planned for the change. ${plan.reason}`;
    return reasonSaysWhatToDo(plan, migrationPlan)
      ? asAlternatives([chooseAction(why), ...changeValue])
      : waysWithoutPlan(why, changeValue);
  }
  return asAlternatives([
    chooseAction(
      `${failedTypeChangeText(change)} Plan the change with ${quotedPlan(plan)}; then write the conversion in the migration.ts that plan writes; then ${plan.afterPlan}`,
    ),
    ...changeValue,
  ]);
}

/** The ways out without a migration for rows that hold NULL in a field that becomes required. */
function setValueOrKeepOptional(report: RowsWithoutValueReport, updateAgain: string): RunnerAdvice {
  const keep = optionalFields([report], 'the field');
  return [
    chooseAction(`Set a value in ${theRows(report.rows)}`),
    ...(keep === undefined
      ? []
      : [
          editFileAction(
            `To keep ${keep.text} optional, make ${keep.one ? 'it' : 'them'} optional again in the contract source${updateAgain}`,
          ),
        ]),
  ];
}

/** The way out without a migration for rows that have no value for a new required field. */
function makeOptional(
  reports: readonly RowsWithoutValueReport[],
  updateAgain: string,
): RunnerAdvice {
  const optional = optionalFields(reports, theFields(reports));
  return optional === undefined
    ? []
    : [editFileAction(`Make ${optional.text} optional in the contract source${updateAgain}`)];
}

/** The way out of rows without a value for `db update`, which plans and applies in one step. */
export function dbUpdateRowsWithoutValueAdvice(
  reports: readonly RowsWithoutValueReport[],
  migrationPlan: MigrationPlanArguments,
  invocation: CliInvocation,
): RunnerAdvice {
  const flags = backfillFlags(reports);
  const plan = printedWayToTarget(invocation, migrationPlan, flags);
  const [first] = reports;
  const updateAgain = withSentences(
    `; then ${emitStep(invocation)}; then run ${quoted(dbUpdateToEmitted(invocation))}`,
    afterRunToEmitted(invocation, 'the failed run', dbUpdateRerun(invocation, []), 'advanceRef'),
  );
  const holdNull = first?.reason === 'nullValues';
  const ways: RunnerAdvice = holdNull
    ? setValueOrKeepOptional(first, updateAgain)
    : makeOptional(reports, updateAgain);
  if (flags.length === 0) return asAlternatives(ways);
  let planned: string;
  if (plan.kind === 'none' || plan.kind === 'at-target') {
    planned = `No migration can be planned to backfill those rows. ${plan.reason}`;
    if (!reasonSaysWhatToDo(plan, migrationPlan)) return waysWithoutPlan(planned, ways);
  } else if (plan.kind === 'on-disk') {
    planned = plan.text;
  } else {
    planned = `Plan it with ${quotedPlan(plan)}; then fill the backfill steps in the migration.ts that plan writes; then ${plan.afterPlan}`;
  }
  return asAlternatives(
    holdNull ? [...ways, chooseAction(planned)] : [chooseAction(planned), ...ways],
  );
}

/**
 * The fields of the reports the contract can make optional, which leaves out discriminators: in the words the caller
 * gives for all of them, or by name when a discriminator is left out. Undefined when every field is a discriminator.
 */
function optionalFields(
  reports: readonly RowsWithoutValueReport[],
  allOfThem: string,
): { readonly text: string; readonly one: boolean } | undefined {
  const optional = reports.filter(({ discriminator }) => !discriminator);
  if (optional.length === 0) {
    return undefined;
  }
  const named = distinct(optional.flatMap(({ field }) => (field === undefined ? [] : [field])));
  if (optional.length === reports.length || named.length === 0) {
    return { text: allOfThem, one: reports.length === 1 };
  }
  const [only] = named;
  return named.length === 1 && only !== undefined
    ? { text: `field "${only}"`, one: true }
    : { text: `fields ${named.map((field) => `"${field}"`).join(', ')}`, one: false };
}

function theFields(reports: readonly RowsWithoutValueReport[]): string {
  const named = new Set(reports.flatMap(({ field }) => (field === undefined ? [] : [field])));
  return named.size > 1 ? 'the fields' : 'the field';
}

function distinct(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}

/** The first report of each enum value, in the order the reports name them. */
function onePerEnumValue(
  reports: readonly RowsHoldingValueReport[],
): readonly RowsHoldingValueReport[] {
  return reports.filter(
    (report, index) =>
      reports.findIndex(({ enumValue }) => enumValue === report.enumValue) === index,
  );
}

function renameFlags(reports: readonly RowsHoldingValueReport[]): readonly string[] {
  return onePerEnumValue(reports).map(({ enumValue, enumName }) =>
    statementFlag({ verb: 'rename', text: `${enumValue}:${enumName}.<new member>` }),
  );
}

function deleteFlags(reports: readonly RowsHoldingValueReport[]): readonly string[] {
  return onePerEnumValue(reports).map(({ enumValue }) =>
    statementFlag({ verb: 'delete', text: enumValue }),
  );
}

function newMember(reports: readonly RowsHoldingValueReport[], invocation: CliInvocation): string {
  const enumNames = distinct(reports.map(({ enumName }) => `"${enumName}"`));
  const enums =
    enumNames.length === 1 ? `enum ${enumNames[0]}` : `each of enums ${enumNames.join(', ')}`;
  return `To keep that data under a new enum value, add a member to ${enums} in the contract source; then run ${quoted(cliCommand(invocation, 'contract emit'))}`;
}

/** The edits the target gives that keep the data, each call on its own lines as the migration.ts holds it; undefined when it gives none. */
function swapCalls(reports: readonly RowsHoldingValueReport[]): string | undefined {
  const swaps = reports.flatMap(({ keepDataEdit }) =>
    keepDataEdit === undefined
      ? []
      : [`Replace:\n${keepDataEdit.remove}\nwith:\n${keepDataEdit.replaceWith}`],
  );
  return swaps.length === 0 ? undefined : swaps.join('\n');
}

const KEPT_VALUE = 'where <stored value> is a stored value the enum keeps';

/** The run's statements, without the deletes of the enum values that failed. */
function otherStatements(
  invocation: CliInvocation,
  reports: readonly RowsHoldingValueReport[],
): readonly string[] {
  const failed = deleteFlags(reports);
  return (invocation.statementArgs ?? []).filter((flag) => !failed.includes(flag));
}

function storedValuesText(reports: readonly RowsHoldingValueReport[]): string {
  const values = distinct(reports.map(({ value }) => JSON.stringify(value)));
  return values.length === 1
    ? `the stored value ${values[0]} to one the enum keeps`
    : `each of the stored values ${values.join(', ')} to one its enum keeps`;
}

/** The way out when the data of required columns holds stored values `db update` removes. */
export function dbUpdateRowsHoldingValueAdvice(
  reports: readonly RowsHoldingValueReport[],
  migrationPlan: MigrationPlanArguments,
  invocation: CliInvocation,
): RunnerAdvice {
  const others = otherStatements(invocation, reports);
  const deletes = deleteFlags(reports);
  const rename = chooseAction(
    `${newMember(reports, invocation)}; then run ${quoted(cliCommand(invocation, 'db update', [...others, ...renameFlags(reports)]))}`,
  );
  const plan = printedWayToTarget(invocation, migrationPlan, [...others, ...deletes]);
  if (plan.kind === 'on-disk') return asAlternatives([rename, chooseAction(plan.text)]);
  if (plan.kind === 'none' || plan.kind === 'at-target') {
    return asAlternatives([
      rename,
      chooseAction(
        `No migration can be planned to keep that data. ${plan.reason}. To keep that data under another stored value, change ${storedValuesText(reports)} in the database yourself, then run ${quoted(dbUpdateRerun(invocation, [...others, ...deletes]))}`,
      ),
    ]);
  }
  const swaps = swapCalls(reports);
  if (swaps === undefined) return [rename];
  return asAlternatives([
    rename,
    chooseAction(
      `To keep that data by hand, plan the change with ${quotedPlan(plan)}; then make the edits below in the migration.ts that plan writes, ${KEPT_VALUE}; then ${plan.afterPlan}.\n${swaps}`,
    ),
  ]);
}

function migrateRowsHoldingValueAdvice(
  reports: readonly RowsHoldingValueReport[],
  failedMigration: FailedMigrationText | undefined,
  invocation: CliInvocation,
): RunnerAdvice {
  const { file, run } = failedMigrationFile(failedMigration);
  const swaps = swapCalls(reports);
  const byHand =
    swaps === undefined
      ? []
      : [
          editFileAction(
            `To keep that data by hand, make the edits below in ${file}, ${KEPT_VALUE}; then ${run}; then run ${dbMigrateAgain(invocation)}.\n${swaps}`,
          ),
        ];
  if (failedMigration === undefined) return byHand;
  const plan = replacingPlan(failedMigration, renameFlags(reports));
  if (plan.kind === 'none') {
    const [inPlace] = byHand;
    return [
      keepingMigration(
        failedMigration,
        plan.reason,
        inPlace ??
          editFileAction(
            `To keep that data, add an operation to ${file} that updates the rows holding ${storedValuesList(reports)} to a stored value the enum keeps, before the operation that removes it; then ${run}; then run ${dbMigrateAgain(invocation)}`,
          ),
      ),
    ];
  }
  return asAlternatives([
    replan(
      plan,
      `${newMember(reports, invocation)}; then `,
      failedMigration,
      deleteFlags(reports)
        .map((flag) => `\`${flag}\``)
        .join(' or '),
      `${ADD_COPIED_CODE}; then ${runWrittenFile(invocation, 'that migration.ts')}`,
    ),
    ...byHand,
  ]);
}

function storedValuesList(reports: readonly RowsHoldingValueReport[]): string {
  return distinct(reports.map(({ value }) => JSON.stringify(value))).join(' or ');
}

/** Where the operation that updates the rows goes among the operations of a migration.ts that replaces a check. */
function betweenTheChecks(report: RowsFailingCheckReport, replacedCheck: string): string {
  return `after the operation that drops check "${replacedCheck}" and before the operation that adds check "${report.check}"`;
}

function updateOperation(report: RowsFailingCheckReport): string {
  return `an operation that updates those rows to fit check "${report.check}"`;
}

function fixRowsFirst(report: RowsFailingCheckReport, rerun: string): NextAction {
  return chooseAction(
    `Update or delete those rows so they fit check "${report.check}"; then run ${quoted(rerun)}`,
  );
}

/** The way out when existing rows fail a check `db update` adds: it cannot keep the data while the check it replaces holds. */
export function dbUpdateRowsFailingCheckAdvice(
  report: RowsFailingCheckReport,
  migrationPlan: MigrationPlanArguments,
  invocation: CliInvocation,
): RunnerAdvice {
  const update = dbUpdateRerun(invocation);
  const { replacedCheck } = report;
  if (replacedCheck === undefined) return [fixRowsFirst(report, update)];
  const cannotKeep = `${quoted(cliCommand(invocation, 'db update'))} cannot keep this data`;
  const plan = printedWayToTarget(invocation, migrationPlan, invocation.statementArgs ?? []);
  if (plan.kind === 'on-disk') return [chooseAction(`${cannotKeep}. ${plan.text}`)];
  if (plan.kind === 'none' || plan.kind === 'at-target') {
    return [
      chooseAction(
        `${cannotKeep}, and no migration can be planned for it. ${plan.reason}. Drop check "${replacedCheck}" in the database yourself; then update those rows to fit check "${report.check}"; then run ${quoted(update)}`,
      ),
    ];
  }
  return [
    chooseAction(
      `${cannotKeep}. Plan the change with ${quotedPlan(plan)}; then add ${updateOperation(report)} to the migration.ts that plan writes, ${betweenTheChecks(report, replacedCheck)}; then ${plan.afterPlan}`,
    ),
  ];
}

function migrateRowsFailingCheckAdvice(
  report: RowsFailingCheckReport,
  failedMigration: FailedMigrationText | undefined,
  invocation: CliInvocation,
): RunnerAdvice {
  const { replacedCheck } = report;
  if (replacedCheck === undefined) {
    return [fixRowsFirst(report, dbMigrateRerun(invocation))];
  }
  const { file, run } = failedMigrationFile(failedMigration);
  return [
    editFileAction(
      `To keep the data, add ${updateOperation(report)} to ${file}, ${betweenTheChecks(report, replacedCheck)}; then ${run}; then run ${dbMigrateAgain(invocation)}`,
    ),
  ];
}

/**
 * The way out of rows without a value for `db init`: a migration plan needs an origin contract,
 * which a database that `db init` never initialized does not have.
 */
export function dbInitRowsWithoutValueAdvice(
  reports: readonly RowsWithoutValueReport[],
  invocation: CliInvocation,
): RunnerAdvice {
  const field = reports[0]?.field;
  const subject = field === undefined ? 'it' : `field "${field}"`;
  return [
    editFileAction(
      `Make ${subject} optional in the contract source; then run ${quoted(cliCommand(invocation, 'contract emit'))} and ${quoted(cliCommand(invocation, 'db init', invocation.rerunArgs ?? []))}; then make it required again in the contract source; then ${emitStep(invocation)}; then run ${quoted(cliCommand(invocation, 'db update', invocation.rerunArgs ?? []))}, which says how to give the rows a value`,
    ),
  ];
}

/**
 * A failed migration as the advice names it: its directory relative to where the user ran the
 * CLI, its name, the `node` command that runs its `migration.ts`, and the CLI invocation the other
 * printed commands repeat.
 */
interface FailedMigrationText {
  readonly directory: string;
  readonly name: string;
  /** The `--from` that plans the migration again once its directory is deleted. */
  readonly replanFrom: MigrationPlanArgument;
  readonly nodeCommand: string;
  readonly invocation: CliInvocation;
}

function failedMigrationText(
  failed: FailedMigrationOnDisk,
  invocation: CliInvocation,
): FailedMigrationText {
  const dirName = basename(failed.directory);
  const directory = printedPath(invocation, failed.directory);
  return {
    directory,
    name: dirName.slice(dirName.indexOf('_') + 1),
    replanFrom: failed.replanFrom,
    nodeCommand: selfEmitCommand(invocation, join(failed.directory, 'migration.ts')),
    invocation,
  };
}

/** The `migration plan` that replaces the failed migration once its directory is deleted. */
function replacingPlan(failed: FailedMigrationText, flags: readonly string[]): PrintedPlan {
  return printedPlan(failed.invocation, { from: failed.replanFrom }, [
    '--name',
    failed.name,
    ...flags,
  ]);
}

type ReplacingPlan = Exclude<PrintedPlan, { readonly kind: 'none' }>;

function startsSentence(lead: string): boolean {
  return lead === '' || lead.endsWith('. ');
}

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** `action`, which leaves the failed migration in place, with a warning at the start of its label not to delete that migration. `reason` says why no plan can replace it. */
function keepingMigration(
  failed: FailedMigrationText,
  reason: string,
  action: NextAction,
): NextAction {
  return {
    ...action,
    label: `Keep \`${failed.directory}\`: no migration plan can replace it once it is deleted. ${reason}. ${action.label}`,
  };
}

/**
 * Planning the failed migration again with `plan`. `lead` is the text before the first step. When it
 * is empty or ends a sentence, the step starts in upper case; otherwise it goes on with that sentence.
 */
function replan(
  plan: ReplacingPlan,
  lead: string,
  failed: FailedMigrationText,
  except: string | undefined = undefined,
  afterPlan = `${ADD_COPIED_CODE}, and fill in the rest of it; then ${RUN_PLANNED_FILE}; then run ${dbMigrateAgain(failed.invocation)}`,
): NextAction {
  const others =
    except === undefined ? OTHER_STATEMENTS : `${OTHER_STATEMENTS} except any ${except}`;
  return chooseAction(
    `${lead}${startsSentence(lead) ? capitalized(copyCode(failed.directory)) : copyCode(failed.directory)}; then delete \`${failed.directory}\`; then plan the migration again with ${quotedPlan(plan)}, ${others}; then ${afterPlan}`,
  );
}

/**
 * Where to fix code written in the failed migration's `migration.ts`, and the command that runs the
 * file again.
 */
function failedMigrationFile(failedMigration: FailedMigrationText | undefined): {
  readonly file: string;
  readonly run: string;
} {
  if (failedMigration === undefined) {
    return { file: 'the migration.ts of the failed migration', run: 'run that file with node' };
  }
  return {
    file: `\`${failedMigration.directory}/migration.ts\``,
    run: `run \`${failedMigration.nodeCommand}\``,
  };
}

function migrateFailedTypeChangeAdvice(
  change: FailedTypeChangeReport,
  failedMigration: FailedMigrationText | undefined,
  invocation: CliInvocation,
): RunnerAdvice {
  const changeText = failedTypeChangeText(change);
  const { file, run } = failedMigrationFile(failedMigration);
  switch (change.by) {
    case 'conversion':
      return [
        editFileAction(
          `${changeText} Fix the conversion in ${file}; then ${run}; then run ${dbMigrateAgain(invocation)}`,
        ),
      ];
    case 'cast':
      return migrateFailedCastAdvice(change, changeText, failedMigration, invocation);
    default:
      change.by satisfies FutureCase;
      return [
        failedMigration === undefined
          ? chooseAction(
              `${changeText} Find the migration that changes field "${change.field}" with ${quoted(cliCommand(invocation, 'migration list'))}; then check how it converts the values of the field; then run ${dbMigrateAgain(invocation)}`,
            )
          : editFileAction(
              `${changeText} Check how ${file} converts the values of field "${change.field}"; then ${run}; then run ${dbMigrateAgain(invocation)}`,
            ),
      ];
  }
}

function migrateFailedCastAdvice(
  change: FailedTypeChangeReport,
  changeText: string,
  failedMigration: FailedMigrationText | undefined,
  invocation: CliInvocation,
): RunnerAdvice {
  const { file, run } = failedMigrationFile(failedMigration);
  const convert = statementFlag({ verb: 'convert', text: change.field });
  if (failedMigration === undefined) {
    return asAlternatives([
      chooseAction(
        `${changeText} Find the migration that changes field "${change.field}" with ${quoted(cliCommand(invocation, 'migration list'))}; then copy any code you wrote in its migration.ts; then delete its directory; then plan the migration again from the contract it starts from with \`${convert}\`; then ${ADD_COPIED_CODE}, and write the conversion in it; then ${RUN_PLANNED_FILE}; then run ${dbMigrateAgain(invocation)}`,
      ),
      ...changeValueAdvice(change, dbMigrateAgain(invocation)),
    ]);
  }
  const deleted = `\`${statementFlag({ verb: 'delete', text: change.field })}\``;
  const convertInPlace = editFileAction(
    `${changeText} ${file} changes field "${change.field}" ${castReplacement(change.reason)} with your own conversion of the values; then ${run}; then run ${dbMigrateAgain(invocation)}`,
  );
  const changeValue = changeValueAdvice(change, dbMigrateAgain(invocation));
  const plan = replacingPlan(failedMigration, [convert]);
  return asAlternatives(
    plan.kind === 'none'
      ? [keepingMigration(failedMigration, plan.reason, convertInPlace), ...changeValue]
      : [convertInPlace, ...changeValue, replan(plan, '', failedMigration, deleted)],
  );
}

function castReplacement(reason: FailedTypeChangeReport['reason']): string {
  switch (reason) {
    case 'noCast':
      return 'with a cast the database does not have between these types: replace it';
    case 'value':
      return "with the database's cast, which met a value it cannot cast: replace that cast";
    default:
      return "with the database's cast, which failed: replace that cast";
  }
}

function migrateRowsWithoutValueAdvice(
  reports: readonly RowsWithoutValueReport[],
  failedMigration: FailedMigrationText | undefined,
  invocation: CliInvocation,
): RunnerAdvice {
  const [first] = reports;
  if (first?.reason === 'backfillMissedRows') {
    const { file, run } = failedMigrationFile(failedMigration);
    const step =
      first.field === undefined
        ? 'The backfill step'
        : `The backfill step of field "${first.field}"`;
    return [
      editFileAction(
        `${step} left those rows without a value. Make its run fill every row in ${file}; then ${run}; then run ${dbMigrateAgain(invocation)}`,
      ),
    ];
  }
  const flags = backfillFlags(reports);
  const plan =
    flags.length === 0 || failedMigration === undefined
      ? undefined
      : replacingPlan(failedMigration, flags);
  const again = (opening: string) =>
    plan === undefined || plan.kind === 'none' || failedMigration === undefined
      ? undefined
      : replan(plan, opening, failedMigration);
  const inPlace = (action: NextAction) =>
    plan?.kind === 'none' && failedMigration !== undefined
      ? keepingMigration(failedMigration, plan.reason, action)
      : action;
  const one = reports.length === 1;
  if (reports.every(({ reason }) => reason === 'nullValues')) {
    const rerun = chooseAction(
      one
        ? `Set a value in ${theRows(first?.rows ?? 0)}; then run ${dbMigrateAgain(invocation)}`
        : `Set a value in the rows that hold NULL in each of ${fieldList(reports)}; then run ${dbMigrateAgain(invocation)}`,
    );
    const backfill = again('');
    const fields = optionalFields(reports, one ? 'the field' : 'those fields');
    const keep =
      fields === undefined
        ? []
        : [
            failedMigration === undefined
              ? editFileAction(
                  `To keep ${fields.text} optional, make ${fields.one ? 'it' : 'them'} optional again in the contract source; then ${emitStep(invocation)}; then plan the failed migration again`,
                )
              : keepOptional(
                  fields.text,
                  fields.one ? 'it' : 'them',
                  failedMigration,
                  reports.some(
                    ({ dataTransformTakesInvariant }) => dataTransformTakesInvariant === true,
                  ),
                  invocation,
                ),
          ].filter((action) => action !== undefined);
    return asAlternatives([inPlace(rerun), ...(backfill === undefined ? [] : [backfill]), ...keep]);
  }
  if (first?.reason === 'nullValues') {
    const notEnough =
      'The migration also adds a required field the existing rows have no value for, so setting values is not enough.';
    const backfill = again(`${notEnough} `);
    if (backfill !== undefined) return [backfill];
    if (failedMigration !== undefined) {
      const newFields = reports.filter(({ reason }) => reason === 'newField');
      return [
        inPlace(
          editFileAction(
            `${notEnough} Set a value in the rows that hold NULL, and ${fillInPlace(newFields, failedMigration, invocation)}`,
          ),
        ),
      ];
    }
    const newFields = optionalFields(
      reports.filter(({ reason }) => reason === 'newField'),
      'the new fields',
    );
    return [
      newFields === undefined
        ? resolveTheCause(invocation)
        : editFileAction(
            `${notEnough} Make ${newFields.text} optional in the contract source; then ${emitStep(invocation)}; then plan the failed migration again`,
          ),
    ];
  }
  const fields = theFields(reports);
  const required = again(`To keep ${fields} required, `);
  if (plan?.kind === 'none' && failedMigration !== undefined) {
    return [
      inPlace(
        editFileAction(
          `To keep ${fields} required, ${fillInPlace(reports, failedMigration, invocation)}`,
        ),
      ),
    ];
  }
  const optional = optionalFields(reports, fields);
  if (required === undefined) {
    return [
      optional === undefined
        ? resolveTheCause(invocation)
        : editFileAction(
            `Make ${optional.text} optional in the contract source; then ${emitStep(invocation)}; then plan the failed migration again`,
          ),
    ];
  }
  return asAlternatives([
    required,
    ...(optional === undefined
      ? []
      : [
          editFileAction(
            `Make ${optional.text} optional in the contract source; then ${emitStep(invocation)}; then plan the failed migration again`,
          ),
        ]),
  ]);
}

/**
 * Giving the rows of new required fields a value in the failed migration itself, for when no plan
 * can replace it: the shape `migration plan --backfill` writes, made by hand.
 */
function fillInPlace(
  reports: readonly RowsWithoutValueReport[],
  failedMigration: FailedMigrationText,
  invocation: CliInvocation,
): string {
  const { file, run } = failedMigrationFile(failedMigration);
  const flags = backfillFlags(reports)
    .map((flag) => `\`${flag}\``)
    .join(' ');
  const shape = flags === '' ? '`migration plan --backfill`' : `\`migration plan\` with ${flags}`;
  const field = reports.length === 1 ? 'the field' : 'each field';
  return `give the existing rows a value for ${fieldList(reports)} in the migration itself, in the shape ${shape} writes: add ${field} as optional, unless it already is, fill the rows that have no value, and only then make it required. Make that change in ${file}; then ${run}; then run ${dbMigrateAgain(invocation)}`;
}

/**
 * The way out of a failed migration an extension ships: its migrations come with the extension, and
 * `migration plan` plans only the application's contract space. The warning not to edit it comes first,
 * because it holds for both ways out.
 */
function extensionMigrationAdvice(spaceId: string, invocation: CliInvocation): RunnerAdvice {
  const resolve = resolveTheCause(invocation);
  return asAlternatives([
    {
      ...resolve,
      label: `The failed migration belongs to extension space "${spaceId}", whose migrations come with the extension and \`migration plan\` does not plan, so do not edit or plan it again. ${resolve.label}`,
    },
    chooseAction(
      "Ask the extension's author for a version whose migrations apply to this database",
    ),
  ]);
}

function resolveTheCause(invocation: CliInvocation): NextAction {
  return chooseAction(
    `Do what the message says, or fix what it names, then run ${dbMigrateAgain(invocation)}`,
  );
}

/**
 * Keeping `fields` optional by planning the failed migration again; none when no plan can replace it.
 * `dataTransformTakesInvariant` says whether code copied out of the failed migration can run in a
 * migration that starts and ends at the same contract, for when the plan writes no migration.
 */
function keepOptional(
  fields: string,
  pronoun: string,
  failedMigration: FailedMigrationText,
  dataTransformTakesInvariant: boolean,
  invocation: CliInvocation,
): NextAction | undefined {
  const plan = replacingPlan(failedMigration, []);
  if (plan.kind === 'none') return undefined;
  const apply = quoted(dbMigrateToEmitted(invocation));
  return editFileAction(
    withSentences(
      `To keep ${fields} optional, make ${pronoun} optional again in the contract source; then ${emitStep(invocation)}; then ${copyCode(failedMigration.directory)}; then delete \`${failedMigration.directory}\`; then plan the migration again with ${quotedPlan(plan)}, ${OTHER_STATEMENTS}. If that plan writes a migration, ${ADD_COPIED_CODE}; then ${RUN_PLANNED_FILE}; then run ${apply}. If it writes none (it prints \`No changes detected\` or \`No changes to plan\`) and you copied no code, run ${apply}. If it writes none and you copied code, ${
        dataTransformTakesInvariant
          ? codeAtSameContract(failedMigration, invocation)
          : codeRunByHand(invocation)
      }`,
      [
        'Each of these runs also applies any migration the failed run left unapplied',
        ...afterFailedRun(invocation, 'several'),
      ],
    ),
  );
}

/** Why `db migrate` does not run code put in a migration that starts and ends at the same contract, unless a ref requires an invariant it provides. */
const SAME_CONTRACT =
  'a migration for that code would start and end at the same contract, and `db migrate` runs such a migration only when the ref it goes to requires an invariant the migration provides';

/**
 * Where code copied out of a deleted migration goes when planning it again writes no migration, on
 * a target whose `dataTransform` takes an `invariantId`: a migration from the emitted contract to
 * itself, applied to a ref that requires its invariant.
 */
function codeAtSameContract(
  failedMigration: FailedMigrationText,
  invocation: CliInvocation,
): string {
  const newMigration = printedNewMigration(
    invocation,
    failedMigration.replanFrom,
    failedMigration.name,
  );
  const refSet = cliCommand(invocation, 'migration ref set', [
    REF_PLACEHOLDER,
    CONTRACT_PLACEHOLDER,
  ]);
  return `${SAME_CONTRACT}. So write it with ${quoted(newMigration)}; then add the code to the migration.ts it writes, in a \`dataTransform\` with a new \`invariantId\` that no other migration uses; then run that migration.ts with the \`node\` command \`migration new\` prints; then point a new ref, one that declares no policies, at the emitted contract with ${quoted(refSet)}, giving the emitted contract's hash, and add that \`invariantId\` to the \`invariants\` in the ref's file; then run ${quoted(dbMigrateToRef(invocation, REF_PLACEHOLDER))}, which runs that migration`;
}

/**
 * What to do with code copied out of a deleted migration when planning it again writes no migration,
 * on a target whose `dataTransform` takes no `invariantId`, so the advice runs it by hand.
 */
function codeRunByHand(invocation: CliInvocation): string {
  return `${SAME_CONTRACT}, which a data transform on this database cannot provide. So run ${quoted(dbMigrateToEmitted(invocation))}; then run that code's statements against the database yourself, with the database's own client`;
}

const REF_PLACEHOLDER = '<ref>';

function theRows(rows: number): string {
  return rows === 1 ? 'that row' : `those ${rows} rows`;
}

function fieldList(reports: readonly RowsWithoutValueReport[]): string {
  return reports
    .map(({ field }) => (field === undefined ? undefined : `"${field}"`))
    .filter((field) => field !== undefined)
    .join(', ');
}

/** Running an edited migration.ts changes the migration's hash, which a database that applied it no longer matches. */
const ONLY_IF_UNAPPLIED = 'if no other database has applied it';
const IF_APPLIED_ELSEWHERE =
  'If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases';

function migrateSchemaCheckAdvice(
  failedMigration: FailedMigrationText | undefined,
  invocation: CliInvocation,
): RunnerAdvice {
  const emit = quoted(cliCommand(invocation, 'contract emit'));
  if (failedMigration === undefined) {
    const editedByHand = editFileAction(
      `If a migration you edited by hand does not reach its destination contract, find it with ${quoted(cliCommand(invocation, 'migration list'))}; then, ${ONLY_IF_UNAPPLIED}, change its operations to resolve the issues listed; then run its migration.ts with \`node\`; then run ${dbMigrateAgain(invocation)}. ${IF_APPLIED_ELSEWHERE}`,
    );
    if (invocation.rerunArgs?.includes('--to') === true) return [editedByHand];
    return asAlternatives([
      editFileAction(
        `If the contract source does not describe the schema you want, change it to resolve the issues listed; then run ${emit}; then run ${quoted(cliCommand(invocation, 'migration status'))}. If it prints a \`migration plan\`, run that; then run the migration.ts it writes with the \`node\` command it prints; then run ${dbMigrateAgain(invocation)}. Otherwise run the command it prints`,
      ),
      editedByHand,
    ]);
  }
  const { file, run } = failedMigrationFile(failedMigration);
  const fixMigration = editFileAction(
    `If ${file} does not reach its destination contract, for example after a hand edit, and no other database has applied that migration, change its operations to resolve the issues listed; then ${run}; then run ${dbMigrateAgain(invocation)}. ${IF_APPLIED_ELSEWHERE}`,
  );
  const plan = replacingPlan(failedMigration, []);
  if (plan.kind === 'none') return [keepingMigration(failedMigration, plan.reason, fixMigration)];
  return asAlternatives([
    editFileAction(
      `If the contract source does not describe the schema you want, change it to resolve the issues listed; then run ${emit}; then ${copyCode(failedMigration.directory)}; then delete \`${failedMigration.directory}\`; then plan the migration again with ${quotedPlan(plan)}; then ${ADD_COPIED_CODE}; then ${RUN_PLANNED_FILE}; then run ${applyToEmitted(invocation)}`,
    ),
    fixMigration,
  ]);
}

/** Objects in the database as a sentence names them, such as `function f() and view public.v`. */
export function listedBlockingObjects(objects: readonly BlockingObject[]): string {
  const named = objects.map(({ kind, name }) => `${kind} ${name}`);
  return named.length === 1
    ? (named[0] ?? '')
    : `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`;
}

/** The way out when objects in the database keep an operation from running. */
export function blockingObjectsAdvice(
  objects: readonly BlockingObject[],
  rerun: string,
): RunnerAdvice {
  return [
    chooseAction(
      `Drop or change ${listedBlockingObjects(objects)} in the database yourself; then run \`${rerun}\``,
    ),
  ];
}

/**
 * Whether the runner refused the database because it does not provide what the contract requires. Its message already says what to do, and no command can change the server, so such a failure gets no advice.
 */
export function refusedForDatabaseCapabilities(failure: MigrationRunnerFailure): boolean {
  return failure.meta.databaseCapabilitiesNotProvided !== undefined;
}

/**
 * The way out of a failed `db migrate` apply: every path and command it prints works from where the
 * CLI ran, with the `--config` it was given.
 */
export function migrateAdvice(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  failedOnDisk: FailedMigrationOnDisk | undefined,
  invocation: CliInvocation,
  signPermitted: boolean,
): RunnerAdvice {
  if (refusedForDatabaseCapabilities(failure)) return [];
  const failedMigration =
    failedOnDisk === undefined ? undefined : failedMigrationText(failedOnDisk, invocation);
  const { blockingObjects } = failure.meta;
  if (blockingObjects !== undefined) {
    return blockingObjectsAdvice(blockingObjects, dbMigrateRerun(invocation));
  }
  if (failedOnDisk?.extensionSpaceId !== undefined) {
    return extensionMigrationAdvice(failedOnDisk.extensionSpaceId, invocation);
  }
  if (facts.failedTypeChange !== undefined) {
    return migrateFailedTypeChangeAdvice(facts.failedTypeChange, failedMigration, invocation);
  }
  if (facts.rowsWithoutValue !== undefined) {
    return migrateRowsWithoutValueAdvice(facts.rowsWithoutValue, failedMigration, invocation);
  }
  if (facts.rowsHoldingValue !== undefined) {
    return migrateRowsHoldingValueAdvice(facts.rowsHoldingValue, failedMigration, invocation);
  }
  if (facts.rowsFailingCheck !== undefined) {
    return migrateRowsFailingCheckAdvice(facts.rowsFailingCheck, failedMigration, invocation);
  }
  if (schemaCheckIssues(failure) !== undefined) {
    return migrateSchemaCheckAdvice(failedMigration, invocation);
  }
  if (facts.failedPrecheck !== undefined) {
    return migrateFailedPrecheckAdvice(facts.failedPrecheck, invocation, signPermitted);
  }
  return [resolveTheCause(invocation)];
}
