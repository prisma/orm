export type {
  Activity,
  ActivityEndedResult,
  ActivityFinalizedResult,
  ActivityInterceptResult,
  ActivityParent,
  ClientActivity,
  ClientActivityEnd,
  ClientActivityEnded,
  ClientActivityKind,
  ClientActivityResult,
  ExecuteInterceptResult,
  QueryInterceptResult,
  RuntimeLog as Log,
  RuntimeMode,
  StartActivity,
  StatementActivity,
  StatementEnded,
  TransactionActivity,
  TransactionEnded,
} from '@internal/framework-components/runtime';
export type { ContractSignatureReadResult } from '@internal/sql-relational-core/ast';
export {
  type ActivityExecuteOptions,
  type ActivityHandle,
  type ActivitySource,
  type ActivitySourceTarget,
  activitySource,
  type BoundPreparedStatement,
  delegatingActivitySource,
  findActivitySource,
  type HashablePlan,
  lazyActivitySource,
  planContentHashOn,
  startActivityOn,
} from '../activity-handle';
export { createAstCodecRegistry } from '../codecs/ast-codec-registry';
export { deriveParamMetadata, encodeParamsWithMetadata } from '../codecs/encoding';
export {
  extractCodecIds,
  validateCodecRegistryCompleteness,
  validateContractCodecMappings,
} from '../codecs/validation';
export { type DelegatingRuntime, delegatingRuntime } from '../delegating-runtime';
export { type SqlExecutionOptions, toRuntimeOptions } from '../execution-options';
export { lowerSqlPlan } from '../lower-sql-plan';
export type { BudgetsOptions } from '../middleware/budgets';
export { budgets } from '../middleware/budgets';
export type { LintsOptions } from '../middleware/lints';
export { lints } from '../middleware/lints';
export type { SqlMiddleware, SqlMiddlewareContext } from '../middleware/sql-middleware';
export {
  type ListParameterReturnType,
  listParameterElementsMayBeNull,
} from '../prepared/bind-site-params';
export {
  type PreparedStatementExecuteTarget as Ea_PreparedStatementExecuteTarget,
  preparedStatementExecute as ea_preparedStatementExecute,
} from '../prepared/prepared-execute';
export {
  type PreparedStatementQueryTarget as Ea_PreparedStatementQueryTarget,
  preparedStatementQuery as ea_preparedStatementQuery,
} from '../prepared/prepared-query';
export {
  type LoweredPreparedStatement,
  PreparedExecutionImpl,
  PreparedStatementImpl,
} from '../prepared/prepared-statement';
export type {
  BindSiteParams,
  Declaration,
  DeclaredCodecId,
  DeclaredNullable,
  ParamSpec,
  ParamsFromDeclaration,
  PrepareCallback,
  PreparedExecution,
  PreparedFor,
  PreparedStatement,
} from '../prepared/types';
export type {
  ContractSignatureReader,
  RuntimeFamilyAdapter,
  RuntimeTelemetryEvent,
  TelemetryOutcome,
  VerifyContractSignatureOption,
} from '../runtime-spi';
export type {
  ExecutionContext,
  RuntimeParameterizedCodecDescriptor,
  SqlExecutionStack,
  SqlExecutionStackWithDriver,
  SqlRuntimeAdapterDescriptor,
  SqlRuntimeAdapterInstance,
  SqlRuntimeDriverInstance,
  SqlRuntimeExtensionDescriptor,
  SqlRuntimeExtensionInstance,
  SqlRuntimeTargetDescriptor,
  SqlStaticContributions,
} from '../sql-context';
export {
  createExecutionContext,
  createSqlExecutionStack,
} from '../sql-context';
export type {
  ActivityRoute,
  CloseRefusal,
  ConnectionProvider,
  Runtime,
  RuntimeConnection,
  RuntimeExecutionOptions,
  RuntimeOptions,
  RuntimeQueryable,
  RuntimeTransaction,
  RuntimeTransactionOptions,
  TransactionContext,
} from '../sql-runtime';
export {
  SqlRuntimeBase,
  withTransaction,
  withTransactionMembers,
} from '../sql-runtime';
export {
  assertInteractiveTransactionsListed,
  type InteractiveTransactionsCapability,
  type InteractiveTransactionsListed,
  interactiveTransactionsAvailable,
  type StackProvides,
} from '../stack-capabilities';
export { createToSql, type RenderedSql, type ToSqlMember } from '../to-sql';
export {
  createTransactionStart as ea_createTransactionStart,
  type TransactionStartTarget as Ea_TransactionStartTarget,
  transactionStart as ea_transactionStart,
} from '../transaction-state';
