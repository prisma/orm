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
// Client-free operations backing the migration/db command surface
// (TML-3173, consolidate-clis slice 1b).
// Standalone operations (for tooling that doesn't need full client).
// These drive the aggregate-pipeline `db init` / `db update` / `db verify`
// flow against a loaded contract-space aggregate.
export type {
  DbSignSpaceFailure,
  DbSignSpaceOutcome,
  ExecuteDbSignResult,
} from '../control-api/operations/db-sign';
export type { ExecuteDbVerifyResult } from '../control-api/operations/db-verify';
export type {
  MigrationPlanArgument,
  MigrationPlanArguments,
  MigrationPlanTargetArgument,
} from '../control-api/operations/plan-arguments';
export {
  buildRefAdvancementFields,
  type ContractIR,
  computeRefAdvancementName,
  NO_REF_ADVANCEMENT,
  type RefAdvancementFields,
} from '../control-api/operations/ref-advancement';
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
export type { StatementText, StatementVerb } from '../control-api/statements/statement-text';
// CLI-specific types
export type {
  AskedDataLoss,
  AskedSubject,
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
  SchemaVerifyOptions,
  VerifyOptions,
} from '../control-api/types';
// Lifecycle helpers for hosts that publish to many output paths
export type { CliInvocation } from '../utils/printed-command';
