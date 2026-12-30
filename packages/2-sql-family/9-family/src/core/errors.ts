import type { StructuredError, StructuredErrorOptions } from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';

type SqlFamilyErrorCode =
  | 'CONTRACT.PRINT_UNSUPPORTED'
  | 'CONTRACT.FOREIGN_KEY_INVALID'
  | 'CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED'
  | 'CONTRACT.INFER_UNSUPPORTED'
  | 'CONTRACT.SIGNATURE_ROW_CORRUPT'
  | 'CONTRACT.PACK_CONTRIBUTION_INVALID'
  | 'CONTRACT.TABLE_AMBIGUOUS'
  | 'CONTRACT.TYPE_UNKNOWN'
  | 'MIGRATION.COLUMN_RENAME_UNMATCHED'
  | 'MIGRATION.INVALID_OPERATION_ENTRY'
  | 'MIGRATION.TABLE_RENAME_UNMATCHED';

export function sqlFamilyError(
  code: SqlFamilyErrorCode,
  message: string,
  options?: StructuredErrorOptions,
): StructuredError {
  return structuredError(code, message, options);
}
