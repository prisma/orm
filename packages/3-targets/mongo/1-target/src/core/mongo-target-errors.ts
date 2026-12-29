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

/** The step after a change in a `migration.ts`. */
export const RUN_MIGRATION_TS: NextAction = {
  kind: 'run-command',
  label: 'Run the file again',
  command: 'node <migration folder>/migration.ts',
};

export const IF_APPLIED =
  'If a database has applied this migration, correct it only where a new migration cannot help: that changes its hash, and `migration status` no longer shows it as applied there.';

export const NEW_HASH_ELSEWHERE =
  'If another database has applied this migration, that changes its hash, and `migration status` no longer shows it as applied there.';

/** What to do about an error, as prose and as steps. */
export interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

export const EXTENSION_MIGRATION_TEXT =
  'This migration belongs to an extension, so only a new version of the extension can change its operations';

/** For a migration an extension ships: the project's copy has no `migration.ts`, and `contract emit` writes a migration only where its folder is missing. */
export const ASK_EXTENSION_AUTHOR: Advice = {
  fix: `${EXTENSION_MIGRATION_TEXT}. Report this error to the author of the extension. When a version with a corrected migration is out, install it, delete the folder of this migration in your project, run contract emit, and run the command again. ${NEW_HASH_ELSEWHERE}`,
  nextActions: [
    { kind: 'user-choice', label: 'Report this error to the author of the extension' },
    {
      kind: 'user-choice',
      label: 'When a version of the extension with a corrected migration is out, install it',
    },
    {
      kind: 'user-choice',
      label: 'Then delete the folder of this migration in your project',
      reason: NEW_HASH_ELSEWHERE,
    },
    {
      kind: 'run-command',
      label: 'Write the corrected migration into your project, and then run the command again',
      command: '{bin} contract emit',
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
