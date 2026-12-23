import type { StructuredError, StructuredErrorOptions } from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';

export type OrmCode = `ORM.${OrmSubcode}`;

type OrmSubcode =
  | 'ACTIVITY_SOURCE_MISSING'
  | 'TABLE_UNKNOWN'
  | 'COLUMN_UNKNOWN'
  | 'FIELD_REQUIRED'
  | 'FIELD_UNKNOWN'
  | 'FIELD_IMMUTABLE'
  | 'RELATION_UNKNOWN'
  | 'RELATION_OTHER_SPACE'
  | 'FILTER_UNSUPPORTED'
  | 'ARGUMENT_INVALID'
  | 'OPERATION_UNSUPPORTED'
  | 'RELATION_ROW_MISSING'
  | 'INCLUDE_INVALID'
  | 'INCLUDE_UNSUPPORTED'
  | 'INTERCEPTED_RESULT_INVALID'
  | 'AGGREGATE_OPERATION_RESERVED'
  | 'AGGREGATE_PROJECTION_ONLY'
  | 'AGGREGATE_SELECTOR_MISSING'
  | 'AGGREGATE_SELECTOR_INVALID'
  | 'AGGREGATE_UNSUPPORTED'
  | 'GROUP_BY_FIELD_MISSING'
  | 'HAVING_EXPRESSION_UNSUPPORTED'
  | 'CURSOR_VALUE_MISSING'
  | 'LOCK_INCOMPATIBLE'
  | 'MUTATION_DATA_MISSING'
  | 'MUTATION_ROW_MISSING'
  | 'ROW_IDENTITY_MISSING'
  | 'VARIANT_KEY_CONFLICT'
  | 'VARIANT_REQUIRED'
  | 'CAPABILITY_MISSING'
  | 'WHERE_MISSING';

export function ormError(
  code: OrmCode,
  message: string,
  options?: StructuredErrorOptions,
): StructuredError {
  return structuredError(code, message, options);
}
