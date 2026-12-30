import type {
  NextAction,
  StructuredError,
  StructuredErrorOptions,
} from '@internal/utils/structured-error';
import { docsUrlFor, structuredError } from '@internal/utils/structured-error';

export type MongoTargetErrorCode =
  | `MIGRATION.${MigrationSubcode}`
  | 'RUNTIME.DECODE_FAILED'
  | 'RUNTIME.ENCODE_FAILED'
  | 'RUNTIME.TEMPORAL_UNAVAILABLE';

type MigrationSubcode =
  | 'CONTRACT_SPACE_VIOLATION'
  | 'DATA_TRANSFORM_CHECK_NOT_READ_ONLY'
  | 'FIELD_NAME_UNSUPPORTED'
  | 'INVALID_OPERATION_ENTRY'
  | 'OPERATION_UNSUPPORTED';

/** The codes the Mongo migration runner returns a failure with. */
export type MongoMigrationRunnerErrorCode =
  | 'MIGRATION.EXECUTION_FAILED'
  | 'MIGRATION.CONCURRENT_CHANGE'
  | 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH'
  | 'MIGRATION.POLICY_VIOLATION'
  | 'MIGRATION.POSTCHECK_FAILED'
  | 'MIGRATION.PRECHECK_FAILED'
  | 'MIGRATION.SCHEMA_VERIFY_FAILED'
  | (`MIGRATION.${string}` & {});

/**
 * What advice can ask the user to change for an operation: the `migration.ts` of an application
 * migration on disk; nothing in this project for an extension's migration, whose operations come
 * from its package; or the contract, for an operation planned from it with no migration directory,
 * as under `db update` and `db init`.
 */
export type OperationSource = 'appMigration' | 'extensionMigration' | 'contract';

export function choice(label: string): NextAction {
  return { kind: 'user-choice', label };
}

export function edit(label: string): NextAction {
  return { kind: 'edit-file', label };
}

/** How a step in words says which flags a command that acts on the database takes. */
export const FLAGS = 'with the same --db and --config as this command';

/** The same for `db sign`, which moves the project's `db` ref unless it is told not to. */
export const SIGN_FLAGS = `${FLAGS}, and with --no-advance-ref unless this is your development database`;

/** The step after a change in a `migration.ts`. `after` names the change, since somebody may read only this step. */
export function runMigrationTs(after: string): NextAction {
  return {
    kind: 'run-command',
    label: `${after}, run the file, which writes ops.json again`,
    command: 'node <migration folder>/migration.ts',
  };
}

/** The edit before {@link runMigrationTs} when a wrong migration was corrected, with the condition of that edit. */
export const CORRECTED_MIGRATION_TS =
  'After you corrected the migration.ts of a migration that no database has finished';

/** `contract emit` in words and without a `command`: whoever writes the step doesn't know the `--config` of the run (ADR 239). */
const RUN_CONTRACT_EMIT = 'run contract emit, with the --config of this command if it had one';

/** The step after a change of the contract source. `after` names the change. */
export function emitContract(after: string): NextAction {
  return choice(`${after}, ${RUN_CONTRACT_EMIT}`);
}

/** Whether `step` is one that runs `contract emit`, also one of the family's stored operations. */
export function isEmitContractStep({ label }: NextAction): boolean {
  return label.includes(RUN_CONTRACT_EMIT);
}

/** The first words of a step that moves `collections`, continued with "then": a write in between makes a collection anew under the old name, which the run can then drop. `until` says when they may go on. */
export function stopWrites(collections: string, until: string): string {
  return `stop the application's writes to ${collections}, and keep them stopped until ${until}`;
}

/** The condition of a step that plans a stopped migration again, or prepares for it. That no database has finished it is not enough: the new migration starts before what the stopped one has changed, so it can drop a collection that holds renamed documents. */
export const AFTER_A_LOOK_AT_THE_STOPPED =
  'but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop';

/** What to do about an error, as prose and as steps. Somebody may read and do one step alone, so each begins with the condition it is right under. The terminal prints no `reason`, so a warning belongs in the label. */
export interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

/** The condition of a step that runs the command again, when an operation without a check ran before the stop: the next run repeats it. */
export const IF_UNCHECKED_MAY_REPEAT =
  'Only if the ops without a check that this migration has already run, such as a dropCollection, can run again without harm';

/** The words of a step after a condition. */
function continued(label: string): string {
  return /^(?!Prisma\b)[A-Z][a-z]*\b/.test(label)
    ? `${label.charAt(0).toLowerCase()}${label.slice(1)}`
    : label;
}

/** `steps`, each beginning with `condition`, if there is one: somebody may read only one of them. */
export function under(
  condition: string | undefined,
  steps: readonly NextAction[],
): readonly NextAction[] {
  return condition === undefined
    ? steps
    : steps.map((step) => ({ ...step, label: `${condition}: ${continued(step.label)}` }));
}

/** The step that ends most ways out, once `when` holds. The command stands in words, because whoever makes the step doesn't know its flags, and it names none, because a list that isn't complete would leave out others, such as `--to`. */
export function runCommandAgain(when: string): NextAction {
  return choice(`${when}, run the command again`);
}

/** Steps as advice: the same steps as prose, one sentence each. */
export function adviceOfSteps(steps: readonly NextAction[]): Advice {
  return {
    fix: steps.map(({ label, url }) => `${label}${url === undefined ? '' : `: ${url}`}.`).join(' '),
    nextActions: steps,
  };
}

/** The section with the look and every step for planning a stopped migration again. */
export const PLANNING_AGAIN_URL = docsUrlFor('planning-a-stopped-mongodb-migration-again');

/** The step that plans a new migration in place of the stopped one, which `step` says. The section has the look and every command, and deletes the stopped migration last, because the plan starts from it. `more` are whole sentences to add. */
export function planAgain(step: string, more: readonly string[] = []): NextAction {
  return {
    kind: 'open-url',
    label: [`${step}, ${AFTER_A_LOOK_AT_THE_STOPPED}.`, ...more].join(' ').replace(/\.$/, ''),
    url: PLANNING_AGAIN_URL,
  };
}

const GOING_AROUND_URL = docsUrlFor('going-around-a-mongodb-migration-that-a-database-has-applied');

const FINISHED = 'If a database has finished the migration';

function goAround(finished: string): string {
  return `${finished}, leave its files as they are, and write a new migration that goes around it`;
}

/** The way out when a database has finished the migration, which `finished` says. */
export function goAroundSteps(finished = FINISHED): readonly NextAction[] {
  return [
    { kind: 'user-choice', label: goAround(finished) },
    {
      kind: 'open-url',
      label: `${finished}, follow the steps for going around it`,
      url: GOING_AROUND_URL,
    },
  ];
}

/** The link to the steps for going around a migration, for when `condition` holds. */
export function goAroundLink(condition: string): NextAction {
  return {
    kind: 'open-url',
    label: `If ${condition}, follow the steps for going around that migration`,
    url: GOING_AROUND_URL,
  };
}

/** For a wrong migration of the application: `change`, which continues "in migration.ts, ", only if no database has finished it. */
export function correctOrGoAround(change: string): Advice {
  const correct = `If no database has finished this migration, correct it: in migration.ts, ${change}`;
  return {
    fix: `${correct}. Then run the file again. ${goAround(FINISHED)}.`,
    nextActions: [
      { kind: 'edit-file', label: correct },
      runMigrationTs(CORRECTED_MIGRATION_TS),
      ...goAroundSteps(),
    ],
  };
}

export const EXTENSION_MIGRATION_TEXT =
  'This migration belongs to an extension, so only a new version of the extension can change its operations';

const ASK_FOR_RELEASE =
  'This migration belongs to an extension, so leave its files as they are, and ask the author of the extension for a release with a migration that goes around this one';

/** The steps for a migration an extension ships, which the application can neither change nor go around. The last one runs the command again, only if `condition` holds. */
export function askExtensionAuthor(condition?: string): readonly NextAction[] {
  return [
    { kind: 'user-choice', label: ASK_FOR_RELEASE },
    {
      kind: 'user-choice',
      label:
        'Once the extension has a release that goes around this migration, install that release',
    },
    choice(
      `Once a release that goes around this migration is installed, ${RUN_CONTRACT_EMIT}, which writes its new migration into your project`,
    ),
    ...under(condition, [
      runCommandAgain('Once the new migration of the extension is in your project'),
    ]),
  ];
}

export const ASK_EXTENSION_AUTHOR: Advice = {
  fix: `${ASK_FOR_RELEASE}. Install that release, run contract emit, and run the command again.`,
  nextActions: askExtensionAuthor(),
};

export function mongoTargetError(
  code: MongoTargetErrorCode,
  message: string,
  options?: StructuredErrorOptions,
): StructuredError {
  return structuredError(code, message, options);
}

export function errorBigNumberWrongType(codecId: string, received: string): StructuredError {
  return mongoTargetError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' writes a BigNumber, but received ${received}.`,
    {
      why: 'The codec writes the value a BigNumber holds, which keeps every digit. A number holds only about 16 significant digits, so the field does not accept one, and it does not accept decimal text, which Decimal(as: string) reads and writes.',
      fix: 'Pass a BigNumber imported from @prisma/orm-mongo/bson, such as new BigNumber("12.50"), or author the field as Decimal(as: string) to write decimal text.',
      meta: { codecId, received },
    },
  );
}
