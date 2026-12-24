import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';

export type Prisma6MongoDiagnosticCode = `PSL.PRISMA6_MONGO_${Prisma6MongoSubcode}`;

type Prisma6MongoSubcode =
  | 'PROVIDER_MISMATCH'
  | 'ID_INVALID'
  | 'COMPOSITE_ID_UNSUPPORTED'
  | 'NATIVE_TYPE_UNSUPPORTED'
  | 'UPDATED_AT_TYPE_UNSUPPORTED'
  | 'DEFAULT_UNSUPPORTED'
  | 'COMPOSITE_MAP_UNSUPPORTED'
  | 'COMPOSITE_INDEX_PATH_UNSUPPORTED'
  | 'REFERENTIAL_ACTIONS_NOT_APPLIED'
  | 'RELATION_MAP_UNSUPPORTED'
  | 'RELATIONS_LEFT_OUT'
  | 'ID_LISTS_NOT_SYNCED'
  | 'MAPPED_ID_LIST_UNSUPPORTED'
  | 'INDEX_ARGUMENT_UNSUPPORTED'
  | 'INDEX_ALREADY_EXISTS'
  | 'INDEX_NAME_DUPLICATE'
  | 'INDEX_NAME_INVALID'
  | 'TEXT_INDEX_LIMIT'
  | 'GENERATED_VALUE_CONFLICT'
  | 'IGNORED_FIELD_REFERENCED'
  | 'SCHEMA_UNSUPPORTED'
  | 'VIEW_UNSUPPORTED'
  | 'UNKNOWN_ATTRIBUTE'
  | 'UNSUPPORTED_TYPE'
  | 'SCHEMA_READ_FAILED'
  | 'CONTRACT_INVALID';

export function prisma6Diagnostic(
  code: Prisma6MongoDiagnosticCode,
  message: string,
  sourceId: string,
  span: PslSpan | undefined,
): ContractSourceDiagnostic {
  return { code, message, sourceId, ...(span !== undefined ? { span } : {}) };
}
