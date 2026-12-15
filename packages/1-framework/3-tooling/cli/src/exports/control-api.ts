/**
 * Programmatic Control API for Prisma ORM.
 *
 * This module exports the control client factory and types for programmatic
 * access to control-plane operations without using the CLI.
 *
 * @see README.md "Programmatic Control API" section for usage examples
 * @module
 */

// Re-export core control plane types for consumer convenience
export type {
  ControlStack,
  MigrationOperationSubject,
  MigrationPlanSubjects,
  MigrationSubject,
  ResolvedMigrationStatement,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
// Client factory
export { createControlClient } from '../control-api/client';

// Contract enrichment (merges framework-derived capabilities and extension pack metadata)
export { enrichContract } from '../control-api/contract-enrichment';
// Client-free operations backing the migration/db command surface
// (TML-3173, consolidate-clis slice 1b).
export { errorFromCaught } from '../control-api/operations/caught-errors';
export { mapContractAtError } from '../control-api/operations/contract-at-errors';
export { executeContractEmit } from '../control-api/operations/contract-emit';
export {
  type ResolveContractRefToSnapshotOptions,
  type ResolveContractRefToSnapshotSuccess,
  resolveContractRefToSnapshot,
} from '../control-api/operations/contract-snapshot-resolution';
export {
  appContractStandInFromIdentity,
  type BuildAggregateInputs,
  buildContractSpaceAggregate,
  buildReadAggregate,
  loadContractRawSafely,
  loadContractSpaceAggregateForCli,
  mapIntegrityViolations,
  refuseContractSpaceIntegrity,
  refuseDeclaredExtensionTargetMismatch,
  refusePackageCorruptionOnAggregate,
} from '../control-api/operations/contract-space-aggregate-loader';
export {
  type ContractSpaceSeedPhaseInputs,
  type ContractSpaceSeedPhaseRecord,
  type ContractSpaceSeedPhaseResult,
  runContractSpaceSeedPhase,
} from '../control-api/operations/contract-space-seed-phase';
// Standalone operations (for tooling that doesn't need full client).
// These drive the aggregate-pipeline `db init` / `db update` / `db verify`
// flow against a loaded contract-space aggregate.
export { type ExecuteDbInitOptions, executeDbInit } from '../control-api/operations/db-init';
export {
  type DbSignSpaceFailure,
  type DbSignSpaceOutcome,
  type ExecuteDbSignOptions,
  type ExecuteDbSignResult,
  executeDbSign,
} from '../control-api/operations/db-sign';
export {
  type ExecuteDbUpdateOptions,
  executeDbUpdate,
} from '../control-api/operations/db-update';
export {
  type ExecuteDbVerifyOptions,
  type ExecuteDbVerifyResult,
  executeDbVerify,
} from '../control-api/operations/db-verify';
export { hasMigrationPath } from '../control-api/operations/graph-queries';
export {
  refuseMissingInvariantPath,
  refuseUnknownInvariants,
} from '../control-api/operations/invariants';
export {
  type ContractSourceFailure,
  loadContractSource,
} from '../control-api/operations/load-contract-source';
export {
  type ExecuteMigrateShowPlanOptions,
  executeMigrateShowPlan,
  type MigrateShowMigration,
  type MigrateShowPlanSuccess,
} from '../control-api/operations/migrate-show';
export {
  type CheckSpace,
  checkSingleTarget,
  type EnumerateCheckSpacesInputs,
  enumerateCheckSpaces,
  loadAggregateIntegrityViolations,
  type MigrationCheckOutcome,
  type RunMigrationCheckInputs,
  runMigrationCheck,
} from '../control-api/operations/migration-check';
export { buildMigrationSpaceGraphEntries } from '../control-api/operations/migration-graph';
export {
  listRefsByContractHash,
  migrationSpaceListEntriesFromAggregate,
  type RunMigrationListInputs,
  runMigrationList,
} from '../control-api/operations/migration-list';
export { executeMigrationNewCommand } from '../control-api/operations/migration-new';
export {
  executeMigrationPlanCommand,
  type MigrationPlanResult,
} from '../control-api/operations/migration-plan';
export {
  appliedHashesFromLedger,
  deriveStatusEdgeAnnotations,
  statusForMigrationHash,
} from '../control-api/operations/migration-status-overlay';
export type {
  MigrationPlanArgument,
  MigrationPlanArguments,
  MigrationPlanTargetArgument,
} from '../control-api/operations/plan-arguments';
export {
  type FromResolution,
  type ResolvedContractRef,
  resolveFromForPlan,
  resolveToForPlan,
} from '../control-api/operations/plan-resolution';
export {
  executeRefDeleteCommand,
  executeRefListCommand,
  executeRefSetCommand,
} from '../control-api/operations/ref';
export {
  advanceRefSafely,
  buildRefAdvancementFields,
  type ContractIR,
  computeRefAdvancementName,
  executeRefAdvancement,
  NO_REF_ADVANCEMENT,
  preflightRefAdvancement,
  type RefAdvancementFields,
} from '../control-api/operations/ref-advancement';
export { resolveContractRef, resolveMigrationRef } from '../control-api/operations/ref-resolution';
export { readMigrationRefs } from '../control-api/operations/refs';
export type {
  RenderContractDtsFailure,
  RenderContractDtsFailureCode,
  RenderContractDtsOptions,
  RenderContractDtsResult,
  RenderContractDtsSuccess,
} from '../control-api/render-contract-dts';
export type {
  AnswerPlanQuestions,
  PlanAnswer,
  PlanQuestion,
  PlanQuestionVerb,
} from '../control-api/statements/plan-questions';
export type { AppliedStatementReport } from '../control-api/statements/report-applied-statements';
export {
  type ResolveStatementsInput,
  resolveStatements,
  type StatementOrigin,
} from '../control-api/statements/resolve-statements';
export type { StatementText, StatementVerb } from '../control-api/statements/statement-text';
// CLI-specific types
export type {
  AskedDataLoss,
  AskedSubject,
  ContractEmitOptions,
  ContractEmitResult,
  ContractStoringOption,
  ControlActionName,
  ControlClient,
  ControlClientOptions,
  ControlProgressEvent,
  DbInitOptions,
  DbInitResult,
  DbInitSuccess,
  DbSignOptions,
  DbUpdateOptions,
  DbUpdateResult,
  DbUpdateSuccess,
  EmitContractConfig,
  EmitFailure,
  EmitFailureCode,
  EmitOptions,
  EmitResult,
  EmitSuccess,
  IntrospectOptions,
  OnControlProgress,
  ReadContractResult,
  RewrittenSnapshot,
  SchemaVerifyOptions,
  SnapshotLeftAlone,
  VerifyOptions,
} from '../control-api/types';
// Lifecycle helpers for hosts that publish to many output paths
export { disposeEmitQueue } from '../utils/emit-queue';
export type { CliInvocation } from '../utils/printed-command';
