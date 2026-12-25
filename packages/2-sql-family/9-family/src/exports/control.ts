import { SqlFamilyDescriptor } from '../core/control-descriptor';

// Re-export core types from canonical source
export { checkSqlDefaultText } from '@internal/sql-contract/validators';
export { extractCodecControlHooks } from '../core/assembly';
export {
  capabilityListsFor,
  type ParsedDatabaseVersion,
  parseDatabaseVersion,
} from '../core/capabilities-by-version';
export { sqlFamilyFor } from '../core/control-descriptor';
export type { SqlControlFamilyInstance } from '../core/control-instance';
export type {
  SqlControlTargetDescriptor,
  SqlDescribedContractSpace,
} from '../core/control-target-descriptor';
export type { SqlDefaultFunctionName } from '../core/default-functions';
export { sqlDefaultFunctions } from '../core/default-functions';
export {
  databaseCapabilitiesNotProvidedByVersion,
  type SqlDatabaseCapabilitiesNotProvidedFn,
} from '../core/diff/database-capabilities-not-provided';
export type {
  ContractToSchemaIROptions,
  DefaultResolver,
  DefaultResolverColumn,
} from '../core/migrations/contract-to-schema-ir';
// Contract → SchemaIR conversion for offline migration planning
export {
  contractNamespaceToSchemaIR,
  contractToSchemaIR,
} from '../core/migrations/contract-to-schema-ir';
export type { ControlPolicySubject, SuppressionRecord } from '../core/migrations/control-policy';
export {
  partitionCallsByControlPolicy,
  partitionIssuesByControlPolicy,
} from '../core/migrations/control-policy';
export { checkSpacesDatabaseCapabilities } from '../core/migrations/database-capabilities-check';
export { checkDatabasePoliciesHeld } from '../core/migrations/database-policies-check';
export type {
  StoredEnumValue,
  StoredValueCodec,
  StoredValueReplacement,
  StoredValueRewrite,
} from '../core/migrations/enum-value-planning';
export { encodeStoredValue } from '../core/migrations/enum-value-planning';
export type {
  FieldEventCall,
  PlanFieldEventOperationsOptions,
} from '../core/migrations/field-event-planner';
export { planFieldEventCalls } from '../core/migrations/field-event-planner';
export { fieldOfColumn } from '../core/migrations/field-of-column';
export {
  type FillValueCheck,
  type FillValueTypes,
  fillKeyProblem,
  fillValueProblem,
  type StoredKeyFillField,
  scalarTypeNamesOf,
} from '../core/migrations/fill-value-check';
export type { JsonKeyPath, JsonPath, JsonPathStep } from '../core/migrations/json-path';
export {
  keyPathOf,
  parseJsonPath,
} from '../core/migrations/json-path';
export { exactName, type ModelTable, type SameName } from '../core/migrations/model-storage';
export { storageNameOfOperation } from '../core/migrations/operation-storage-name';
export type {
  CallSubjects,
  SubjectStorage,
} from '../core/migrations/operation-subjects';
export {
  fieldEventStorage,
  subjectsOfCalls,
  unknownCallNames,
} from '../core/migrations/operation-subjects';
export type {
  SqlOperationsLocation,
  SqlOperationsReader,
  SqlTargetOperationsFormat,
} from '../core/migrations/operations-reader';
export {
  createSqlOperationsReader,
  SQL_OPERATIONS_OPEN_PLACES,
} from '../core/migrations/operations-reader';
export {
  plannerFailure,
  runnerFailure,
  runnerSuccess,
} from '../core/migrations/plan-helpers';
export {
  changeInContractSource,
  thenEmit,
} from '../core/migrations/plan-text';
export {
  errorPrismaTablesAtEarlierContract,
  errorPrismaTablesMissing,
  type PrismaTablesLocations,
  type PrismaTablesMissing,
  prismaTablesMissingFailure,
  unlessPrismaContractSpace,
} from '../core/migrations/prisma-tables';
export type { RequiredColumn, RequiredColumnMark } from '../core/migrations/required-column';
export {
  requiredColumnMeta,
  requiredColumnOf,
  requiredColumnsOfMigration,
  rowsWithoutValueFailure,
  variantRowsText,
} from '../core/migrations/required-column';
export {
  ensureNoSpaceDeclaresReservedName,
  type PrismaReservedNames,
  prismaReservedTables,
  reservedNameConflicts,
} from '../core/migrations/reserved-names';
export type {
  ColumnRename,
  ColumnRenameRequest,
} from '../core/migrations/resolve-column-rename';
export {
  resolveColumnRenameAgainst,
  unmatchedColumnRename,
} from '../core/migrations/resolve-column-rename';
export type {
  TableRename,
  TableRenameRequest,
} from '../core/migrations/resolve-table-rename';
export {
  resolveTableRenameAgainst,
  unmatchedTableRename,
} from '../core/migrations/resolve-table-rename';
export type { MarkedRemoval, RowsHoldingValueMark } from '../core/migrations/rows-holding-value';
export {
  removalsOfMigration,
  rowsHoldingValueFailure,
  rowsHoldingValueMeta,
  rowsHoldingValueOf,
} from '../core/migrations/rows-holding-value';
export type {
  SqlSchemaDiffFn,
  SqlSchemaDiffInput,
  SqlSchemaDiffResult,
} from '../core/migrations/schema-differ';
export type { SchemaTables } from '../core/migrations/schema-tables';
export type { SqlQuote, SqlQuotingRules } from '../core/migrations/sql-expression-text';
export { checkSqlExpressionText } from '../core/migrations/sql-expression-text';
export type { SqlSlot } from '../core/migrations/sql-slot';
export { isUnfilledSlot, slotSource, sqlOfSlot } from '../core/migrations/sql-slot';
export {
  createSqlTextSources,
  type SqlTextSources,
} from '../core/migrations/sql-text-sources';
export { sqlTypeLookupsOf } from '../core/migrations/sql-type-lookups';
export type {
  CallWithCompanions,
  FieldStatementColumns,
  NamespaceRename,
  NamespaceStatementTarget,
  PlannedStatement,
  PlannedStatements,
  SingleOperationCall,
  StatementColumn,
  StatementOperations,
  StatementOwnership,
  StatementPlanningTarget,
  TableMove,
  TableRenameByHand,
  TargetRefusal,
  WorkingSchemaOrigins,
} from '../core/migrations/statement-planning';
export {
  appliedStatementsInOrder,
  backfillOfDefaultedField,
  fieldStatementColumns,
  NO_RENAMED_ORIGINS,
  otherSpaceDeclaring,
  plannedStatementsAfter,
  planStatements,
} from '../core/migrations/statement-planning';
export { StorageRenames } from '../core/migrations/storage-renames';
export {
  type PlannedStoredRewrites,
  planStoredRewrites,
  type StoredRewriteCalls,
} from '../core/migrations/stored-rewrites';
export type {
  StoredValueCallClasses,
  StoredValueSubject,
} from '../core/migrations/stored-value-calls';
export { keepRowsEdit } from '../core/migrations/stored-value-calls';
export type { TableNameCaseGuardTable } from '../core/migrations/table-name-case-guard';
export { detectTableNameCaseChanges } from '../core/migrations/table-name-case-guard';
export { columnTakesTemporaryValue } from '../core/migrations/temporary-value';
export type {
  CodecControlHooks,
  FieldEvent,
  FieldEventContext,
  ResolveIdentityValueInput,
  SqlControlAdapterDescriptor,
  SqlControlExtensionDescriptor,
  SqlMigrationPlan,
  SqlMigrationPlanContractInfo,
  SqlMigrationPlanner,
  SqlMigrationPlannerPlanOptions,
  SqlMigrationPlanOperation,
  SqlMigrationPlanOperationStep,
  SqlMigrationPlanOperationTarget,
  SqlMigrationRunner,
  SqlMigrationRunnerErrorCode,
  SqlMigrationRunnerExecuteCallbacks,
  SqlMigrationRunnerExecuteOptions,
  SqlMigrationRunnerFailure,
  SqlMigrationRunnerResult,
  SqlMigrationRunnerSuccessValue,
  SqlPlannerConflict,
  SqlPlannerConflictKind,
  SqlPlannerConflictLocation,
  SqlPlannerFailureResult,
  SqlPlannerResult,
  SqlPlannerSuccessResult,
  SqlPlanTargetDetails,
  StorageTypePlanResult,
} from '../core/migrations/types';
export {
  type ConvertedColumn,
  convertedColumnMeta,
  convertedColumnOf,
  unconvertedFieldOf,
} from '../core/migrations/unconverted-field';
export { UnfilledValue } from '../core/migrations/unfilled-value';
export type { DocumentPlace, UnknownKeyProbe } from '../core/migrations/unknown-key-probe';
export { probeUnknownKeys } from '../core/migrations/unknown-key-probe';
export type { StoredKeyFill } from '../core/migrations/value-object-field-fills';
export type { StoredKeyRewrite } from '../core/migrations/value-object-field-planning';
export {
  planVariantColumnClears,
  type VariantColumnClear,
} from '../core/migrations/variant-column-clears';
export type { VariantRowRewrite } from '../core/migrations/variant-planning';
export {
  type VariantRequiredColumn,
  variantRequiredColumn,
} from '../core/migrations/variant-required-column';
export {
  planVariantStorageMoves,
  type VariantRowsNotMoved,
  type VariantStorageMove,
  variantRowsNotMovedMeta,
  variantRowsNotMovedOf,
  variantRowsNotMovedSummary,
  variantStorageMoveCheckId,
  variantStorageMoveCheckText,
  variantStorageMoveNotice,
} from '../core/migrations/variant-storage-moves';
export {
  type BlockingViewsAdviceInput,
  declaredViewsBlockAdvice,
  type ViewTexts,
} from '../core/migrations/view-advice';
export {
  type DeclaredView,
  type PlannedViews,
  planViews,
  type RemovedView,
  type ViewPlace,
  type ViewPlanningInput,
  type ViewStepReason,
} from '../core/migrations/view-planning';
export {
  contractTableNames,
  contractTableNamesByNamespace,
  contractViewNamesByNamespace,
  isUndeclaredOtherMigrationToolTable,
} from '../core/other-migration-tool-tables';
export type { SqlPslBuildContext } from '../core/psl-build/psl-build-context';
export type {
  ContractColumn,
  ContractColumns,
  ReadColumnDefault,
  ReadReportedDefault,
  ReportedBody,
  ReportedLiteralDefault,
} from '../core/reported-defaults';
export {
  contractColumns,
  readColumnDefault,
  readReportedDefault,
} from '../core/reported-defaults';

export default new SqlFamilyDescriptor();
