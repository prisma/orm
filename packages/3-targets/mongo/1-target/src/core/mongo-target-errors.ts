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

/** The step after a change in a `migration.ts`: `run` says what to run. */
export function runMigrationTs(run = 'run the file again'): NextAction {
  return {
    kind: 'run-command',
    label: `Once you have corrected migration.ts, which is right only if no database has applied the migration, ${run}`,
    command: 'node <migration folder>/migration.ts',
  };
}

/** What to do about an error, as prose and as steps. Somebody may read and do one step alone, so each begins with the condition it is right under. The terminal prints no `reason`, so a warning belongs in the label. */
export interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

/** `label` under a condition that comes before every other one it has. */
export function onlyIf(condition: string | undefined, label: string): string {
  return condition === undefined
    ? label
    : `${condition}: ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

/** The step that ends most ways out, once `when` holds, and only if `condition` does. The command stands in words, because whoever makes the step doesn't know the `--db` and `--config` of the run. */
export function runCommandAgain(when: string, condition?: string): NextAction {
  return {
    kind: 'user-choice',
    label: onlyIf(
      condition,
      `${when}, run the command again, with the same options, such as --db and --config`,
    ),
  };
}

/** Steps as advice: the same steps as prose, one sentence each. */
export function adviceOfSteps(steps: readonly NextAction[]): Advice {
  return {
    fix: steps.map(({ label, url }) => `${label}${url === undefined ? '' : `: ${url}`}.`).join(' '),
    nextActions: steps,
  };
}

const APPLIED = 'If a database has applied this migration';

function goAround(applied: string): string {
  return `${applied}, leave its files as they are, and write a new migration that goes around it`;
}

/** The way out when a database has applied the migration, which `applied` says. */
export function goAroundSteps(applied = APPLIED): readonly NextAction[] {
  return [
    { kind: 'user-choice', label: goAround(applied) },
    {
      kind: 'open-url',
      label: 'The steps for going around a migration',
      url: docsUrlFor('going-around-a-mongodb-migration-that-a-database-has-applied'),
    },
  ];
}

/** For a wrong migration of the application: `change`, which continues "in migration.ts, ", only if no database has applied it. */
export function correctOrGoAround(change: string): Advice {
  const correct = `If no database has applied this migration, correct it: in migration.ts, ${change}`;
  return {
    fix: `${correct}. Then run the file again. ${goAround(APPLIED)}.`,
    nextActions: [{ kind: 'edit-file', label: correct }, runMigrationTs(), ...goAroundSteps()],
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
    {
      kind: 'run-command',
      label:
        'Once a release that goes around this migration is installed, write its new migration into your project',
      command: '{bin} contract emit',
    },
    runCommandAgain('Once the new migration of the extension is in your project', condition),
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
