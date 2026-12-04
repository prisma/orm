import type { StructuredError, StructuredErrorOptions } from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';

export type MongoTargetErrorCode =
  | `MIGRATION.${MigrationSubcode}`
  | 'RUNTIME.DECODE_FAILED'
  | 'RUNTIME.ENCODE_FAILED'
  | 'RUNTIME.TEMPORAL_UNAVAILABLE';

type MigrationSubcode =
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

export function mongoTargetError(
  code: MongoTargetErrorCode,
  message: string,
  options?: StructuredErrorOptions,
): StructuredError {
  return structuredError(code, message, options);
}

export function errorBigDecimalWrongType(codecId: string, received: string): StructuredError {
  return mongoTargetError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' writes a BigDecimal, but received ${received}.`,
    {
      why: 'The codec writes the value a BigDecimal holds, which keeps every digit. A number holds only about 16 significant digits, so the field does not accept one, and it does not accept decimal text, which Decimal(as: string) reads and writes.',
      fix: 'Pass a BigDecimal imported from @prisma/orm-mongo/bson, such as new BigDecimal("12.50"), or author the field as Decimal(as: string) to write decimal text.',
      meta: { codecId, received },
    },
  );
}

export function errorBigDecimalOfAnotherCopy(codecId: string): StructuredError {
  return mongoTargetError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' received a BigDecimal from another installed copy of @formatjs/bigdecimal than the one Prisma reads and writes.`,
    {
      why: 'Each installed copy of @formatjs/bigdecimal has its own BigDecimal class, and Prisma writes only values of the class it reads values as, so a read value and a written value compare and calculate together.',
      fix: 'Import BigDecimal from @prisma/orm-mongo/bson and make the value with it.',
      meta: { codecId },
    },
  );
}

export function errorBigDecimalTextTooLong(
  codecId: string,
  shown: string,
  textLength: number,
  longestText: number,
): StructuredError {
  return mongoTargetError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' cannot write the BigDecimal ${shown} as a Decimal128: its decimal text is ${textLength} characters long, and the bson library reads at most ${longestText}.`,
    {
      why: `The codec writes a BigDecimal as decimal text through the bson library, which refuses text of ${longestText + 1} characters or more, and a Decimal128 holds no value whose text is that long.`,
      fix: 'Pass a BigDecimal of at most 34 significant digits, with no digit at a place below 1E-6176 and a magnitude of at most 9.999999999999999999999999999999999E+6144.',
      meta: { codecId, received: shown },
    },
  );
}

export function errorBigDecimalNotDecimal128(
  codecId: string,
  shown: string,
  broken: readonly string[],
): StructuredError {
  return mongoTargetError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' cannot write the BigDecimal ${shown} as a Decimal128: ${broken.join('; ')}.`,
    {
      why: 'A Decimal128 holds at most 34 significant digits, with no digit at a place below 1E-6176 and a magnitude of at most 9.999999999999999999999999999999999E+6144, and the codec writes the BigDecimal only as a Decimal128.',
      fix: 'Pass a BigDecimal of at most 34 significant digits, with no digit at a place below 1E-6176 and a magnitude of at most 9.999999999999999999999999999999999E+6144.',
      meta: { codecId, received: shown },
    },
  );
}
