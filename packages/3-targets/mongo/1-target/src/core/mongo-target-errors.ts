import type {
  NextAction,
  StructuredError,
  StructuredErrorOptions,
} from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';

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

/** The condition of a step that deletes a migration or plans it again. That no database has finished it is not enough: the new migration starts before what the stopped one has changed, so it can drop a collection that holds renamed documents. */
export const AFTER_A_LOOK_AT_THE_STOPPED =
  'but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop';

/** The first words of a step that moves `collections`, continued with "then": a write in between makes a collection anew under the old name, which the run can then drop. `until` says when they may go on. */
export function stopWrites(collections: string, until: string): string {
  return `stop the application's writes to ${collections}, and keep them stopped until ${until}`;
}

/** What to do about an error, as prose and as steps. */
export interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

/** Steps as advice: the same steps as prose, one sentence each. */
export function adviceOfSteps(steps: readonly NextAction[]): Advice {
  return {
    fix: steps.map(({ label, url }) => `${label}${url === undefined ? '' : `: ${url}`}.`).join(' '),
    nextActions: steps,
  };
}

const GO_AROUND =
  'If a database has finished the migration, leave its files as they are, and write a new migration that goes around it';

/** The way out when a database has finished the migration: the steps stand in the error reference under `code`. */
export function goAroundSteps(
  code: 'MIGRATION.INVALID_OPERATION_ENTRY' | 'MIGRATION.OPERATION_UNSUPPORTED',
): readonly NextAction[] {
  return [
    { kind: 'user-choice', label: GO_AROUND },
    {
      kind: 'open-url',
      label: 'If a database has finished the migration, follow the steps for going around it',
      url: `https://www.prisma.io/docs/orm/reference/error-reference/${code}`,
    },
  ];
}

/** The link to the steps for going around a migration, for when `condition` holds. */
export function goAroundLink(condition: string): NextAction {
  return {
    kind: 'open-url',
    label: `If ${condition}, follow the steps for going around that migration`,
    url: 'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.INVALID_OPERATION_ENTRY',
  };
}

/** For a wrong migration of the application: `change`, which continues "in migration.ts, ", only if no database has finished it. */
export function correctOrGoAround(
  code: 'MIGRATION.INVALID_OPERATION_ENTRY' | 'MIGRATION.OPERATION_UNSUPPORTED',
  change: string,
): Advice {
  const correct = `If no database has finished this migration, correct it: in migration.ts, ${change}`;
  return {
    fix: `${correct}. Then run the file again. ${GO_AROUND}.`,
    nextActions: [
      { kind: 'edit-file', label: correct },
      runMigrationTs(CORRECTED_MIGRATION_TS),
      ...goAroundSteps(code),
    ],
  };
}

export const EXTENSION_MIGRATION_TEXT =
  'This migration belongs to an extension, so only a new version of the extension can change its operations';

const ASK_FOR_RELEASE =
  'Ask the author of the extension for a release with a migration that goes around this one';

/** For a migration an extension ships, which the application can neither change nor go around. */
export const ASK_EXTENSION_AUTHOR: Advice = {
  fix: `This migration belongs to an extension, so leave its files as they are. ${ASK_FOR_RELEASE}. Install that release, run contract emit, and run the command again.`,
  nextActions: [
    {
      kind: 'user-choice',
      label: ASK_FOR_RELEASE,
      reason: 'This migration belongs to an extension, so leave its files as they are.',
    },
    { kind: 'user-choice', label: 'Install the release that goes around this migration' },
    choice(
      `After you installed that release, ${RUN_CONTRACT_EMIT}, which writes its new migration into your project`,
    ),
    {
      kind: 'user-choice',
      label: 'Once the new migration of the extension is in your project, run the command again',
    },
  ],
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
