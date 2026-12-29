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
