export { capabilityKeysText } from '../capability-messages';
export type { CapabilityProvider } from '../capability-providers';
export { CONNECTION, capabilityKeysProvidedBy, DATABASE } from '../capability-providers';
export type { CheckExpressionRenderer } from '../check-expressions';
export { reachesAny, referenceKey } from '../check-expressions';
export { declaredJsonType } from '../codec-json-type';
export {
  providesEntityHandleLowering,
  providesPslEntityPlacement,
  requiresNameUniqueAcrossNamespaces,
} from '../entity-handle-lowering-hook';
export { valueSetEntityKind } from '../entity-kinds';
export type { ForeignKeyAuthoringInput } from '../foreign-key-materialization';
export {
  declaredBackingObjectName,
  declaredIndexesServeForeignKey,
  FOREIGN_KEY_INDEX_UNRESOLVED,
  materializeForeignKeysAndIndexes,
} from '../foreign-key-materialization';
export type { GeneratedIdColumnAlias } from '../generated-id-column-aliases';
export { GENERATED_ID_COLUMN_ALIAS_NAMESPACES } from '../generated-id-column-aliases';
export {
  derivedBackingIndexIsRedundant,
  derivedBackingIndexNode,
  identicalIndexes,
  indexNodeOf,
  leadingBackingObjectName,
} from '../index-equivalence';
export type { AuthoredIndexInput } from '../index-naming';
export { isAuthoredIndexInput, lowerAuthoredIndex } from '../index-naming';
export type { IndexTypeRegistry } from '../index-types';
export { indexTypeRegistryOf } from '../index-types';
export { normalizeSqlDomain } from '../normal-form';
export { describeRefusedValue } from '../required-capabilities';
export {
  findSqlDataTypeCollision,
  sameSqlColumnType,
  sqlColumnLength,
  sqlStorageType,
} from '../sql-data-type';
export {
  assertNothingCastsFromSqlExpression,
  isSqlExpression,
  readSqlExpression,
  SQL_EXPRESSION_TAG,
  sqlExpressionRegistration,
} from '../sql-expression';
export { deriveValueSetFromEntity } from '../value-set-derivation-hook';
