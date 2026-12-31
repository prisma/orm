import { asNamespaceId, type ContractSignatureRecord } from '@internal/contract/types';
import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import {
  fieldRewriteOf,
  prismaCollectionsMissingFailure,
  signatureSwapFailure,
} from '@internal/family-mongo/control';
import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import { collationsMatch, verifyMongoSchema } from '@internal/family-mongo/schema-verify';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import {
  APP_SPACE_ID,
  type ContractSignatureInsert,
  compareDatabasePolicies,
  type DatabasePolicies,
  databasePoliciesMovedFailure,
  enumValueCoordinateFromJson,
  enumValueStatementText,
  expectAbsent,
  expectPresent,
  type FailedCheck,
  failedPostcheckWhy,
  failedPrecheckWhy,
  fieldStatementText,
  isPrismaContractSpace,
  type KeepDataEdit,
  type MigrationOperationPolicy,
  type MigrationPlan,
  type MigrationPlanOperation,
  type MigrationRunnerExecutionChecks,
  type MigrationRunnerFailure,
  type MigrationRunnerFailureMeta,
  type MigrationRunnerPerSpaceOptions,
  type MigrationRunnerPerSpaceSuccessValue,
  type MigrationSubject,
  migrationRunnerFailure,
  migrationSubjectKey,
  type OperationContext,
  type RowsWithoutValue,
  schemaCheckWhy,
  type VerifyDatabaseSchemaResult,
  withDatabaseUnchanged,
} from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import {
  canonicalize,
  defaultMongoIndexName,
  type MongoContract,
  modelFieldStoredAs,
  propertyBsonTypesOf,
  sameKindOfDocumentIn,
  selectedVariantOf,
  type ValidatorDiscriminator,
  type ValidatorDocumentShape,
  validatorDocumentShapesOf,
  validatorRootShapesOf,
} from '@internal/mongo-contract';
import type { MongoAdapter, MongoQueryable } from '@internal/mongo-lowering';
import type {
  AnyMongoInspectionCommand,
  AnyMongoMigrationOperation,
  MongoDmlCheck,
  MongoDmlOperation,
  MongoFilterExpr,
  MongoInspectionCommandVisitor,
  MongoMigrationCheck,
  MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import {
  CollModCommand,
  CreateCollectionCommand,
  CreateIndexCommand,
  isInspectionCheckSource,
  isMongoDmlOperation,
  ListCollectionsCommand,
  MongoExistsExpr,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoMergeStage,
  type MongoQueryPlan,
  RawAggregateCommand,
  RawDeleteManyCommand,
  RawUpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import type { MongoCollation } from '@internal/mongo-value';
import { mongoshText } from '@internal/mongo-value/bson-text';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, okVoid, type Result } from '@internal/utils/result';
import {
  isStructuredError,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';
import {
  type Advice,
  ASK_EXTENSION_AUTHOR,
  EXTENSION_MIGRATION_TEXT,
  type MongoMigrationRunnerErrorCode,
  mongoTargetError,
} from '../mongo-target-errors';
import {
  PRISMA_COLLECTIONS_LOCATIONS,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '../prisma-collections';
import { COMPARE_LISTED, FilterEvaluator } from './filter-evaluator';
import { IndexFilterEvaluator } from './index-filter-evaluator';
import {
  type RemoveStoredValueOptions,
  unrewritableFieldNameReason,
  unrewritableKeyReason,
} from './migration-factories';
import type { ApplyProgress, CopyCounts, SentCopy } from './mongo-apply-progress';
import {
  type CopyOutcome,
  type CopyReport,
  type CopyUnsafeToRepeat,
  copyReport,
  type NextRunRepeats,
  STEPS_REFERENCE,
} from './mongo-copy-reports';
import { deserializeMongoOps } from './mongo-ops-serializer';
import {
  movesWithCopiedDocumentsLeft,
  pendingRemovals,
  removalIndexesOf,
  type UnionCopy,
  unionCopyOf,
} from './mongo-out-copy-reruns';
import { byHandRenamePlacement, thenEmit } from './mongo-plan-text';
import { type RewriteCollection, rewriteRefusals } from './mongo-rewrite-refusals';
import { storedKeyFieldAt } from './mongo-stored-key-fills';
import { callInSentence, RemoveStoredValueCall, ReplaceStoredValueCall } from './op-factory-call';
import {
  documentsWithObject,
  type JsonPathStep,
  jsonPathText,
  keysOf,
  lacksKey,
  storedKeyPath,
} from './stored-key-path';

const READ_ONLY_CHECK_COMMAND_KINDS: ReadonlySet<string> = new Set(['aggregate', 'rawAggregate']);

const WRITING_STAGES: readonly string[] = ['$out', '$merge'];

/** The stage of an aggregate's pipeline that writes, `$out` or `$merge`, if it has one. */
function writingStageOf(command: MongoQueryPlan['command']): string | undefined {
  if (command instanceof RawAggregateCommand) {
    return command.pipeline
      .flatMap((stage) => WRITING_STAGES.filter((name) => Object.hasOwn(stage, name)))
      .at(0);
  }
  if (command instanceof AggregateCommand) {
    return command.pipeline
      .map((stage) => `$${stage.kind}`)
      .find((name) => WRITING_STAGES.includes(name));
  }
  return undefined;
}

const CHANGED_DOCUMENT_COUNTS = [
  'insertedCount',
  'modifiedCount',
  'upsertedCount',
  'deletedCount',
] as const;

/** Whether a write command's result row says it changed no document: every count it carries is zero. */
function reportsNoChangedDocuments(row: unknown): boolean {
  if (typeof row !== 'object' || row === null) return false;
  const counts = CHANGED_DOCUMENT_COUNTS.map((field) => Reflect.get(row, field)).filter(
    (count) => count !== undefined,
  );
  return counts.length > 0 && counts.every((count) => count === 0);
}

function failedCheckOf(
  operationId: string,
  phase: FailedCheck['phase'],
  check: MongoMigrationCheck,
): FailedCheck {
  return {
    operationId,
    phase,
    description: check.description,
    ...ifDefined(
      'expectation',
      check.object === undefined
        ? undefined
        : check.expect === 'exists'
          ? expectPresent(check.object)
          : expectAbsent(check.object),
    ),
  };
}

export interface MongoMigrationRunnerExecuteOptions
  extends Pick<MigrationRunnerPerSpaceOptions, 'databasePolicies'> {
  readonly plan: MigrationPlan;
  readonly destinationContract: MongoContract;
  readonly policy: MigrationOperationPolicy;
  readonly callbacks?: {
    onOperationStart?(op: MigrationPlanOperation): void;
    onOperationComplete?(op: MigrationPlanOperation): void;
  };
  readonly executionChecks?: MigrationRunnerExecutionChecks;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'mongo', 'mongo'>>;
  readonly strictVerification?: boolean;
  readonly context?: OperationContext;
  /**
   * Per-space verify-result scope. When set, the runner verifies the
   * destination contract against the **full** introspected schema, then
   * applies this to scope the result to the space the contract claims —
   * dropping the `extra` findings for collections a sibling space owns.
   *
   * The target descriptor's `execute` injects this callback, derived from
   * the sibling spaces in the aggregate. Callers that don't scope leave it
   * unset and verify against the whole introspected schema.
   */
  readonly scopeVerifyResult?: (result: VerifyDatabaseSchemaResult) => VerifyDatabaseSchemaResult;
  /** Per-edge breakdown from graph-walk planning; drives per-edge ledger writes. */
  readonly migrationEdges: readonly AggregateMigrationEdgeRef[];
  /** Whether an earlier space of the same apply already changed the database. */
  readonly databaseChangedBefore?: boolean;
  /** The database's policies, which the run checked. A refusal offers only the ways they permit, and the application space's signature is written only while its policies read as these. */
  readonly policiesInForce?: DatabasePolicies;
}

/** A failure of the Mongo runner: one of the codes it returns. */
export interface MongoMigrationRunnerFailure extends MigrationRunnerFailure {
  readonly code: MongoMigrationRunnerErrorCode;
}

/** A space's apply: what the framework reports, and whether it changed the database, its signature and ledger included. */
export interface MongoSpaceSuccessValue extends MigrationRunnerPerSpaceSuccessValue {
  readonly changedDatabase: boolean;
}

export type MongoMigrationRunnerResult = Result<
  MongoSpaceSuccessValue,
  MongoMigrationRunnerFailure
>;

/**
 * What a user can do about a failure. It is separate from the `why`, because an error that reports
 * a copy must leave out the advice to run the command again, and still needs the explanation.
 */
interface FailureAdvice {
  /** The advice when the error reports no copy. It may say to run the command again. */
  readonly withRerun: string;
  /** Used instead when the error reports a copy that a new run would repeat, so it must not say to run the command again. Without it, that error gives no advice of its own. */
  readonly withoutRerun?: string | undefined;
}

/** A failure inside the runner. `execute` later adds either its `advice` or the report on copies to its `why`. */
interface FailureWithAdvice extends MongoMigrationRunnerFailure {
  readonly advice?: FailureAdvice | undefined;
}

type ResultWithAdvice = Result<MongoSpaceSuccessValue, FailureWithAdvice>;

/** The failure as `execute` returns it. After its `why` comes `report`, or without one the advice to run the command again. */
function failureWithReportOrAdvice(
  { code, message, why, advice, meta, cause, stack }: FailureWithAdvice,
  report: CopyReport | undefined,
): MongoMigrationRunnerFailure {
  const completed =
    report === undefined
      ? migrationRunnerFailure(code, message, {
          ...ifDefined('why', joinedSentences(why, advice?.withRerun)),
          meta,
          ...ifDefined('cause', cause),
        })
      : migrationRunnerFailure(
          code,
          `${asSentence(message)} ${report.messageText} ${STEPS_REFERENCE}`,
          {
            ...ifDefined('why', joinedSentences(why, advice?.withoutRerun, report.why)),
            meta: { ...report.meta, ...meta },
            ...ifDefined('cause', cause),
          },
        );
  if (stack !== undefined) completed.stack = stack;
  return completed;
}

function joinedSentences(...texts: readonly (string | undefined)[]): string | undefined {
  const present = texts.filter((text) => text !== undefined);
  return present.length === 0
    ? undefined
    : present
        .map((text, index) => (index < present.length - 1 ? asSentence(text) : text))
        .join(' ');
}

/** The same thrown error, with another message, why or advice. */
function rewritten(
  error: StructuredError,
  changes: Partial<Pick<StructuredError, 'message' | 'why'> & Advice>,
): StructuredError {
  const { message, why, fix, nextActions } = { ...error, message: error.message, ...changes };
  const advised = structuredError(error.code, message, {
    ...ifDefined('why', why),
    ...ifDefined('fix', fix),
    ...ifDefined('nextActions', nextActions),
    ...ifDefined('where', error.where),
    ...ifDefined('severity', error.severity),
    ...ifDefined('meta', error.meta),
    ...ifDefined('docsUrl', error.docsUrl),
    ...ifDefined('cause', error.cause),
  });
  if (error.stack !== undefined) advised.stack = error.stack;
  return advised;
}

function isUnsupportedCheck(error: unknown): error is StructuredError {
  return isStructuredError(error) && error.code === 'MIGRATION.OPERATION_UNSUPPORTED';
}

/** An error the filter evaluator threw, naming the operation whose check it evaluated, with advice for an extension's migration if it is one; any other error as it is. */
function namingOperation(
  error: unknown,
  { id }: AnyMongoMigrationOperation,
  ofExtension: boolean,
): unknown {
  return isUnsupportedCheck(error)
    ? rewritten(error, {
        message: `A check of operation "${id}" cannot be evaluated. ${error.message}`,
        ...(ofExtension ? ASK_EXTENSION_AUTHOR : {}),
      })
    : error;
}

/** The failure for an error thrown while an operation ran, such as a dropped connection, or right after it finished. */
function thrownFailure(
  operation: AnyMongoMigrationOperation,
  error: unknown,
  stoppedAtOperation: boolean,
  outcome: CopyOutcome | undefined,
): MongoMigrationRunnerFailure {
  const { id } = operation;
  const known = outcome === undefined || outcome === 'finished' || outcome === 'stoppedPartway';
  const what = !stoppedAtOperation
    ? `The apply stopped after operation ${id} finished`
    : known
      ? `Operation ${id} failed`
      : outcome === 'noAnswer'
        ? `Operation ${id} was interrupted`
        : `Operation ${id} got no confirmation that its copy was replicated`;
  return migrationRunnerFailure(
    known ? 'MIGRATION.EXECUTION_FAILED' : 'MIGRATION.COPY_OUTCOME_UNKNOWN',
    `${what}: ${reasonOf(error)}`,
    { meta: { operationId: id }, cause: error },
  );
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asSentence(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** A command the server refused: it took no effect, unlike one whose reply was lost or that failed only to reach its write concern. */
function refusedByServer(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && Reflect.get(error, 'name') === 'MongoServerError'
  );
}

/**
 * The failure for an error thrown while the `_prisma` space's own migration ran. Each of its steps skips what an earlier run did and copies only what an earlier run did not, so running the command again finishes it; an error another command running the same migration at the same time causes is a concurrent change. A collection not found counts as one only when `_prisma_migrations`, which only that migration drops, existed when the run began and is gone now, so a missing collection for any other reason is reported as it is.
 */
function prismaContractSpaceThrownFailure(
  operation: AnyMongoMigrationOperation,
  error: unknown,
  releaseCandidateRemovedDuringRun: boolean,
): MongoMigrationRunnerFailure {
  const reason = error instanceof Error ? error.message : String(error);
  const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  const concurrent =
    CONCURRENT_PRISMA_CONTRACT_SPACE_CODES.has(code) ||
    (code === NAMESPACE_NOT_FOUND && releaseCandidateRemovedDuringRun);
  if (concurrent) {
    return migrationRunnerFailure(
      'MIGRATION.CONCURRENT_CHANGE',
      `Operation ${operation.id} failed: ${reason}`,
      {
        why: 'Another command was bringing the records Prisma keeps for itself in this database up to date at the same time. Run the command again: it finishes what is left, and copies nothing twice.',
        meta: { reason: 'prismaContractSpace', operationId: operation.id },
        cause: error,
      },
    );
  }
  return migrationRunnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${operation.id} failed: ${reason}`,
    {
      why: `Operation ${operation.id} failed: ${asSentence(reason)} Fix what the error names, then run the command again. Each step of bringing the records Prisma keeps for itself up to date skips what an earlier run did, and copies only what an earlier run did not, so running the command again finishes it.`,
      meta: { operationId: operation.id },
      cause: error,
    },
  );
}

/** The failure when a data transform with an `$out` or `$merge` copy threw before it sent the copy, as in one of its checks. */
function copyNotStartedFailure(
  operation: AnyMongoMigrationOperation,
  error: unknown,
): MongoMigrationRunnerFailure {
  return migrationRunnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${operation.id} failed before its copy started: ${reasonOf(error)}`,
    {
      why: 'The copy has written nothing.',
      meta: { operationId: operation.id },
      cause: error,
    },
  );
}

/**
 * The failure when an operation throws while it runs a `$merge` move in the form that `migration
 * plan` prints for a `migration.ts`. Such a move is safe to repeat, and the error says so: see
 * {@link copyTargetOfTransform}.
 */
function repeatableMoveFailure(
  operation: AnyMongoMigrationOperation,
  error: unknown,
): MongoMigrationRunnerFailure {
  return migrationRunnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${operation.id} failed: ${reasonOf(error)}`,
    {
      why: 'The error does not show whether its copy finished. The copy matches documents by _id, so the next run writes none a second time.',
      meta: { operationId: operation.id },
      cause: error,
    },
  );
}

/**
 * The same thrown error. `report` and whether the failed apply changed the database are added to
 * its `why` and its `meta`. Its `fix` and `nextActions` are dropped, because they may tell the user
 * to run the command again.
 */
function errorWithCopyReport(
  error: StructuredError,
  { id }: AnyMongoMigrationOperation,
  report: CopyReport,
  databaseUnchanged: boolean,
): StructuredError {
  const { why, meta } = withDatabaseUnchanged(
    migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', error.message, {
      ...ifDefined(
        'why',
        joinedSentences(
          error.why,
          `The apply stopped at operation ${id}. ${report.messageText} ${report.why}`,
        ),
      ),
      meta: { ...report.meta, ...error.meta },
    }),
    databaseUnchanged,
  );
  const reported = structuredError(error.code, error.message, {
    ...ifDefined('why', why),
    ...ifDefined('where', error.where),
    ...ifDefined('severity', error.severity),
    meta,
    ...ifDefined('docsUrl', error.docsUrl),
    ...ifDefined('cause', error.cause),
  });
  if (error.stack !== undefined) reported.stack = error.stack;
  return reported;
}

/**
 * Where a data transform's aggregate copies to with `$out` or `$merge`, if it does. `undefined`
 * for the move the planner prints into a collection that is not time-series, which a re-run can
 * repeat safely: its `$merge` matches each document by `_id`.
 */
function copyTargetOfTransform(operation: AnyMongoMigrationOperation): CopyTarget | undefined {
  if (!isMongoDmlOperation(operation) || operation.operationClass !== 'data') return undefined;
  if (isPlannerMergeMove(operation.run)) return undefined;
  for (const plan of operation.run) {
    const target = copyTargetOf(plan);
    if (target !== undefined) return target;
  }
  return undefined;
}

/**
 * Whether `run` is the copy the planner prints for a move into a collection that is not
 * time-series: an aggregate of a `$match`, then `$set` and `$unset` stages that keep each
 * document's `_id`, ending in `$merge` with only its `into` collection. That has to be another
 * collection than the one the aggregate reads: a copy into the same one changes what the next run
 * reads.
 */
function isPlannerMergeMove(run: readonly MongoQueryPlan[]): boolean {
  const [plan, ...more] = run;
  const command = plan?.command;
  if (more.length > 0 || !(command instanceof RawAggregateCommand)) return false;
  const [first, ...rest] = command.pipeline;
  const last = rest.at(-1);
  const renames = (stage: Record<string, unknown>) =>
    (Object.hasOwn(stage, '$set') || Object.hasOwn(stage, '$unset')) && keepsId(stage);
  const merge: unknown = last?.['$merge'];
  return (
    first !== undefined &&
    Object.keys(first).join() === '$match' &&
    last !== undefined &&
    Object.keys(last).join() === '$merge' &&
    typeof merge === 'object' &&
    merge !== null &&
    Object.keys(merge).join() === 'into' &&
    typeof Reflect.get(merge, 'into') === 'string' &&
    Reflect.get(merge, 'into') !== plan?.collection &&
    rest.slice(0, -1).every(renames)
  );
}

function hasCheck(operation: AnyMongoMigrationOperation): boolean {
  return operation.postcheck.length > 0;
}

/** Whether a run skips an operation whose check shows it already ran. */
function runSkips(checks: MigrationRunnerExecutionChecks | undefined): boolean {
  return checks?.postchecks !== false && checks?.idempotencyChecks !== false;
}

function runnerFailure(
  code: MongoMigrationRunnerErrorCode,
  summary: string,
  options?: {
    readonly why?: string;
    readonly advice?: FailureAdvice | undefined;
    readonly meta?: MigrationRunnerFailureMeta;
  },
): ResultWithAdvice {
  return notOk(
    Object.assign(
      migrationRunnerFailure(code, summary, options),
      ifDefined('advice', options?.advice),
    ),
  );
}

function storageHashMovedFailure(
  space: string,
  expectedFrom: string | null,
  found: ContractSignatureRecord | null,
  destination: ContractSignatureInsert,
): MongoMigrationRunnerFailure & { readonly code: 'MIGRATION.CONCURRENT_CHANGE' } {
  return migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'The contract signature was modified by another process during migration execution.',
    {
      meta: {
        reason: 'storageHash',
        spaceId: space,
        expectedStorageHash: expectedFrom,
        foundStorageHash: found?.storageHash ?? null,
        destinationStorageHash: destination.storageHash,
      },
    },
  );
}

function signatureChangedFailure(
  space: string,
  expectedFrom: string,
  destination: ContractSignatureInsert,
): FailureWithAdvice & { readonly code: 'MIGRATION.CONCURRENT_CHANGE' } {
  const failure = migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'The contract signature was modified by another process during migration execution.',
    {
      why: 'Another process changed the contract signature and changed it back while this run was writing it.',
      meta: {
        reason: 'signatureChanged',
        spaceId: space,
        expectedStorageHash: expectedFrom,
        destinationStorageHash: destination.storageHash,
      },
    },
  );
  return Object.assign(failure, { advice: { withRerun: 'Run the command again.' } });
}

/** The mongosh query that finds the documents a DML operation's first precheck matches. */
function precheckFind(op: MongoDmlOperation, collection: string): string {
  const source = op.precheck[0]?.source.command;
  const match: unknown =
    source instanceof RawAggregateCommand
      ? Reflect.get(source.pipeline[0] ?? {}, '$match')
      : undefined;
  return `db.getCollection(${JSON.stringify(collection)}).find(${mongoshText(match ?? {})})`;
}

/**
 * The failure when a field rename's before-check finds documents that already hold the new name,
 * which `$rename` would overwrite: what to look for and fix, and that the plan resumes.
 */
function renameOverwriteRefusal(op: MongoDmlOperation, before: Ran): ResultWithAdvice | undefined {
  const rewrite = fieldRewriteOf(op);
  if (rewrite === undefined) return undefined;
  const renames: unknown = Reflect.get(rewrite.command.update, '$rename');
  const to: unknown =
    typeof renames === 'object' && renames !== null
      ? Reflect.get(renames, rewrite.field)
      : undefined;
  if (typeof to !== 'string') return undefined;
  const find = precheckFind(op, rewrite.collection);
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${op.id} stopped: some documents in collection ${rewrite.collection} already hold ${to} as well as ${rewrite.field}`,
    {
      why: `Renaming ${rewrite.field} to ${to} would overwrite their ${to}. Find them with ${find} in mongosh, and move or remove one of the two values in each.`,
      advice: {
        withRerun: rerunText('Once the documents are fixed, run the command again', before),
      },
      meta: { operationId: op.id, name: op.name },
    },
  );
}

/**
 * The failure when a key rename's before-check finds objects that already hold the new key, which
 * the rename would overwrite: how to find them, and that the plan resumes.
 */
function storedKeyRenameRefusal(op: MongoDmlOperation, before: Ran): ResultWithAdvice | undefined {
  const rewrite = op.meta?.rewrite;
  if (rewrite?.kind !== 'renameStoredKey') return undefined;
  const keyPath = storedKeyPath(rewrite.field, rewrite.path);
  if (!keyPath.ok) return undefined;
  const from = JSON.stringify(keyPath.value.key);
  const to = JSON.stringify(rewrite.to);
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${op.id} stopped: some objects at path ${JSON.stringify(keyPath.value.objectsText)} in field ${rewrite.field} of collection ${rewrite.collection} already hold key ${to} as well as key ${from}`,
    {
      why: `Renaming key ${from} to ${to} would overwrite their ${to}. Find them with ${precheckFind(op, rewrite.collection)} in mongosh, and remove one of the two keys from each of those objects.`,
      advice: {
        withRerun: rerunText('Once the documents are fixed, run the command again', before),
      },
      meta: { operationId: op.id, name: op.name },
    },
  );
}

/**
 * The failure when a collection rename's before-check finds that the new collection already exists.
 */
function renameTargetExistsRefusal(
  op: MongoMigrationPlanOperation,
  failed: MongoMigrationCheck,
  before: Ran,
  migration: MigrationOfOperation,
): ResultWithAdvice | undefined {
  const rename = op.execute.find(
    (step) => step.command instanceof RenameCollectionCommand,
  )?.command;
  if (!(rename instanceof RenameCollectionCommand) || failed.expect !== 'notExists') {
    return undefined;
  }
  const { collection: from, to } = rename;
  const drop = rerunText(
    `If ${to} holds nothing you need, drop it, then run the command again`,
    before,
  );
  const source = sourceOf(migration);
  const withRerun = {
    appMigration: `${drop} If an earlier operation of the same migration created ${to}, as a createIndex on ${to} does, change its migration.ts: ${byHandRenamePlacement(from, to)}. Then run node on that migration.ts; then drop ${to}; then run the command again. If ${to} is a temporary name that a refused rename suggested, you can instead delete this migration; then ${thenEmit(newTemporaryName(to))}; then plan again.`,
    extensionMigration: `${drop} ${EXTENSION_MIGRATION_TEXT}.`,
    contract: `${drop} If ${to} is a temporary name that a refused rename suggested, you can instead ${thenEmit(newTemporaryName(to))}; then run the command again.`,
  }[source];
  const withoutRerun = {
    appMigration: `${canBeDroppedText(to)} If you need its documents, rename it to another name. If an earlier operation of the same migration created ${to}, as a createIndex on ${to} does, change its migration.ts: ${byHandRenamePlacement(from, to)}; then ${RUN_MIGRATION_TS_TEXT}; then drop ${to}.`,
    extensionMigration: `${canBeDroppedText(to)} If you need its documents, rename it to another name. ${EXTENSION_MIGRATION_TEXT}.`,
    contract: canBeDroppedText(to),
  }[source];
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${op.id} stopped: collection ${to} already exists, so collection ${from} cannot be renamed to it`,
    {
      advice: { withRerun, withoutRerun },
      meta: { operationId: op.id },
    },
  );
}

/** What to do with a collection that is in the way, for an error that must not say to run the command again. */
function canBeDroppedText(name: string): string {
  return `If ${name} holds nothing you need, drop it.`;
}

const ONLY_WRITES_OPS_TEXT = 'which only writes its ops.json again and does not touch the database';

/** Says to run a changed `migration.ts` with node, for `withoutRerun`: it adds that this does not touch the database, so that nobody takes it for running the migration again. */
const RUN_MIGRATION_TS_TEXT = `run that migration.ts with node, ${ONLY_WRITES_OPS_TEXT}`;

/** The `createCollection` call of `op`, when its before-check that the collection is absent failed. */
function failedCreateOf(
  op: MongoMigrationPlanOperation,
  failed: MongoMigrationCheck,
): CreateCollectionCommand | undefined {
  const create = op.execute.find(
    (step) => step.command instanceof CreateCollectionCommand,
  )?.command;
  return create instanceof CreateCollectionCommand && failed.expect === 'notExists'
    ? create
    : undefined;
}

function createOptionsText(create: CreateCollectionCommand, source: OperationSource): string {
  const set = create.validator !== undefined;
  const name = create.collection;
  switch (source) {
    case 'appMigration':
      return `the options the createCollection call of this migration's migration.ts sets, ${set ? 'its validator among them' : 'and no validator, since that call sets none'}`;
    case 'extensionMigration':
      return `the options the createCollection operation of this migration sets in the extension's package, ${set ? 'its validator among them' : 'and no validator, since that operation sets none'}`;
    case 'contract':
      return `the options the contract gives collection ${name}, ${set ? 'its validator among them' : `and no validator, since the contract gives ${name} none`}`;
  }
}

/**
 * The failure when a create's before-check finds a collection of that name. With skips on, the
 * create's after-check did not take it as the one it makes: made another way, with other options.
 * With skips off, the runner did not compare its options, so it may be the one an earlier run made.
 */
function createTargetExistsRefusal(
  op: MongoMigrationPlanOperation,
  failed: MongoMigrationCheck,
  before: Ran,
  migration: MigrationOfOperation,
): ResultWithAdvice | undefined {
  const create = failedCreateOf(op, failed);
  if (create === undefined || op.postcheck.length === 0) return undefined;
  const name = create.collection;
  const source = sourceOf(migration);
  const creator = source === 'contract' ? 'this run' : 'this migration';
  const options = createOptionsText(create, source);
  const drop = rerunText(
    `If ${name} holds nothing you need, drop it, then run the command again`,
    before,
  );
  if (!before.skips) {
    return runnerFailure(
      'MIGRATION.PRECHECK_FAILED',
      `Operation ${op.id} stopped: collection ${name} already exists`,
      {
        why: `Postchecks or idempotency checks are turned off, so the runner did not compare the options of collection ${name} with ${options}.`,
        advice: {
          withRerun: `${drop} Otherwise give collection ${name} those options if it lacks them; then run the command again with postchecks and idempotency checks on, which skip the creation once collection ${name} has them.`,
          withoutRerun: `${canBeDroppedText(name)} Otherwise give collection ${name} those options if it lacks them. A run with postchecks and idempotency checks on skips the creation once collection ${name} has them.`,
        },
        meta: { operationId: op.id },
      },
    );
  }
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${op.id} stopped: collection ${name} already exists without the options ${creator} creates it with`,
    {
      advice: {
        withRerun: `${drop} Otherwise give collection ${name} ${options}; then run the command again, which skips the creation.`,
        withoutRerun: `${canBeDroppedText(name)} Otherwise give collection ${name} ${options}. The next run then skips the creation.`,
      },
      meta: { operationId: op.id },
    },
  );
}

/**
 * The way past a create with no after-check that keeps the documents of a collection the user
 * needs: move the collection aside, let the run create it, then copy the documents back. It needs
 * only `db migrate` and work by hand, so every change policy permits it. The steps are too many for
 * a message, so it names the route and points to the error reference, which holds them. `--to`
 * names an application contract, so an extension's migration is run with the command as it is.
 */
function movedAsideText(
  name: string,
  migration: { readonly space: string; readonly dirName: string },
): string {
  const app = migration.space === APP_SPACE_ID;
  const command = app ? `db migrate --to ${migration.dirName}` : 'the command again';
  const part = app ? '' : ", with its part for an extension's migration";
  return `If ${name} holds documents you need, you can keep them by moving the collection aside: stop the application's writes to it until every step is done, move it to ${name}_kept, run ${command} so this migration creates ${name} with its options, apply to the documents in ${name}_kept the changes that the operations after the create make, and copy them back. Follow every step under "Moving a MongoDB collection aside" in the error reference for MIGRATION.PRECHECK_FAILED${part}, which keep the documents until the copy back is checked.`;
}

/**
 * The drop route, which holds for a collection an earlier run of the command made as for any
 * other: that run may have moved documents into it from a collection it then removed them from.
 */
function dropWarningText(name: string): string {
  return `Drop ${name} only if it holds nothing you need, even when an earlier run of this command created it: an operation of that run may have moved documents into it from a collection it then deleted them from, and those documents are only in ${name}.`;
}

const NEW_EXTENSION_VERSION_TEXT =
  'This migration belongs to an extension, so only a new version of the extension can write its ops.json again.';

const NEXT_STOP_TEXT =
  ' The next run may stop at another create in the same state, in this migration or in another migration it applies; the same steps apply to it.';

/** The space of the migration an operation belongs to, and its directory name when the run knows it. */
interface MigrationOfOperation {
  readonly space: string;
  readonly dirName: string | undefined;
}

/**
 * What advice can ask the user to change for an operation: the `migration.ts` of an application
 * migration on disk; nothing in this project for an extension's migration, whose operations come
 * from its package; or the contract, for an operation planned from it with no migration directory,
 * as under `db update` and `db init`.
 */
type OperationSource = 'appMigration' | 'extensionMigration' | 'contract';

function sourceOf(migration: MigrationOfOperation): OperationSource {
  if (migration.dirName === undefined) return 'contract';
  return migration.space === APP_SPACE_ID ? 'appMigration' : 'extensionMigration';
}

/**
 * For a data operation of an extension's migration, which has no migration.ts in the project, why
 * the advice names none, as a sentence lead. Only a dataTransform in a migration.ts makes an
 * operation of class `data`, so no command plans one from the contract.
 */
function noMigrationTs(source: OperationSource): string {
  if (source === 'contract') {
    throw new InvariantError(
      'A data operation comes from a dataTransform in a migration.ts, so it belongs to a migration directory; this one has none.',
    );
  }
  return `${EXTENSION_MIGRATION_TEXT}. `;
}

/** The contract change that frees a temporary collection name a refused rename suggested and the database already has. */
function newTemporaryName(collection: string): string {
  return `give the model that uses collection ${collection} another temporary name in the contract source, one the database does not have`;
}

/**
 * The directory name of the migration whose operations hold the one at `operationIndex`:
 * `undefined` for an edge with none, as `db update` makes, or with no edge for it.
 */
function migrationDirNameAt(
  edges: readonly AggregateMigrationEdgeRef[],
  operationIndex: number,
): string | undefined {
  let end = 0;
  for (const edge of edges) {
    end += edge.operationCount;
    if (operationIndex < end) return edge.dirName === '' ? undefined : edge.dirName;
  }
  return undefined;
}

/** The `createCollection` call of a create with no after-check, which no run can skip, for an operation that is one. */
function uncheckedCreateOf(
  operation: AnyMongoMigrationOperation,
): CreateCollectionCommand | undefined {
  if (isMongoDmlOperation(operation) || operation.postcheck.length > 0) return undefined;
  const create = operation.execute.find(
    (step) => step.command instanceof CreateCollectionCommand,
  )?.command;
  return create instanceof CreateCollectionCommand ? create : undefined;
}

/**
 * The way past a create with no after-check that leaves the migration as it is: apply what did not
 * run by hand, then sign. `db sign` needs `reconcile`, so the way is left out on a database whose
 * policies permit only migrations (ADR 320).
 */
function signedByHandText(policies: DatabasePolicies | undefined): string {
  if (policies !== undefined && !policies.change.includes('reconcile')) return '';
  return " Or, without moving the documents, leave the migration as it is: apply by hand the operations of this migration that did not run; then run db sign with the name of this migration's directory. db sign checks the collections, their validators and their indexes against the contract this migration leads to, not the documents, so first check yourself that the documents are as the operations you applied leave them. It then records the database at that contract, so the next run starts after this migration. migration status then shows the database as up to date, but does not mark this migration as applied, since no run of it is recorded.";
}

/**
 * The failure when the before-check of a create with no after-check, as migrations emitted before
 * creates had one carry, finds a collection of that name. Nothing lets a run skip this create, so
 * the runner cannot tell whether an earlier run of the migration made the collection.
 */
function uncheckedCreateTargetExistsRefusal(
  op: MongoMigrationPlanOperation,
  create: CreateCollectionCommand,
  before: Ran,
  policies: DatabasePolicies | undefined,
  migration: MigrationOfOperation,
): ResultWithAdvice {
  const name = create.collection;
  const { dirName } = migration;
  if (dirName === undefined) {
    throw new InvariantError(
      `Operation ${op.id} creates collection ${name} with no after-check, which only an ops.json written before creates had one carries, so it belongs to a migration directory; this one has none.`,
    );
  }
  const source = sourceOf(migration);
  const skipped = `the creation is then skipped if ${name} has ${createOptionsText(create, source)}`;
  const emittedAgain =
    source === 'appMigration'
      ? `If no other database has applied this migration, run its migration.ts with node, which writes its ops.json again with the after-check and changes the migration's hash, then run the command again${before.skips ? `: ${skipped}.` : ` with postchecks and idempotency checks on, since only they skip it: ${skipped}.`}`
      : NEW_EXTENSION_VERSION_TEXT;
  const emittedAgainWithoutRerun =
    source === 'appMigration'
      ? `If no other database has applied this migration, run its migration.ts with node, ${ONLY_WRITES_OPS_TEXT}: it adds the after-check and changes the migration's hash. With postchecks and idempotency checks on, ${skipped}.`
      : NEW_EXTENSION_VERSION_TEXT;
  const signedByHand = source === 'appMigration' ? signedByHandText(policies) : '';
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${op.id} stopped: collection ${name} already exists, and this migration's create has no after-check that lets a run skip it`,
    {
      why: `This migration's ops.json was written before a creation had an after-check, so the runner cannot tell whether an earlier run of this migration made collection ${name}.`,
      advice: {
        withRerun: `${emittedAgain} ${dropWarningText(name)} ${rerunText('After you drop it, run the command that stopped again, as you ran it', before)} ${movedAsideText(name, { space: migration.space, dirName })}${signedByHand}${NEXT_STOP_TEXT}`,
        withoutRerun: `${emittedAgainWithoutRerun} ${dropWarningText(name)} If ${name} holds documents you need, you can keep them by moving the collection aside: the steps are under "Moving a MongoDB collection aside" in the error reference for MIGRATION.PRECHECK_FAILED.${signedByHand}`,
      },
      meta: { operationId: op.id },
    },
  );
}

/**
 * {@link uncheckedCreateTargetExistsRefusal}, when `op` is a create with no after-check and its
 * failing check is the one that its collection is absent.
 */
function uncheckedCreateRefusal(
  op: MongoMigrationPlanOperation,
  failed: MongoMigrationCheck,
  before: Ran,
  policies: DatabasePolicies | undefined,
  migration: MigrationOfOperation,
): ResultWithAdvice | undefined {
  const create = uncheckedCreateOf(op);
  if (create === undefined || failed.expect !== 'notExists') return undefined;
  return uncheckedCreateTargetExistsRefusal(op, create, before, policies, migration);
}

/**
 * What a re-run of a data transform's update that stopped part way does with the documents it
 * already changed. An update whose filter is the `$match` of its check, as the transforms the
 * planner writes for `--convert` and `--backfill` are, runs again only over the documents that
 * filter still selects. Whether a changed document left the filter depends on the update, which the
 * user writes, so the text says what happens either way.
 */
function updateRerunText(
  op: MongoDmlOperation,
  plan: MongoQueryPlan,
  beforeText = 'before you run the command again',
): string {
  return runFilterIsCheckFilter(op, plan)
    ? 'When the command runs again, this update changes only the documents its filter still selects, the same documents its check finds. A document it already took out of that filter is not changed again. A document it changed but left inside that filter, as an update of only other fields does, is changed again.'
    : `When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents ${beforeText}.`;
}

function runFilterIsCheckFilter(op: MongoDmlOperation, plan: MongoQueryPlan): boolean {
  const run = plan.command;
  if (!(run instanceof RawUpdateManyCommand) || op.postcheck.length !== 1) return false;
  const [check] = op.postcheck;
  const match = check === undefined ? undefined : noDocumentMatchOf(check, run.collection);
  return match !== undefined && canonicalize(match) === canonicalize(run.filter);
}

/**
 * The `$match` of a check that no document of `collection` matches it: a `notExists` check whose
 * filter keeps every row, over an aggregate of that `$match` and only `$limit` stages after it.
 */
function noDocumentMatchOf(
  check: MongoMigrationCheck | MongoDmlCheck,
  collection: string,
): unknown {
  const { source } = check;
  if (
    check.expect !== 'notExists' ||
    !(
      check.filter instanceof MongoExistsExpr &&
      check.filter.field === '_id' &&
      check.filter.exists
    ) ||
    !('command' in source) ||
    !(source.command instanceof RawAggregateCommand) ||
    source.command.collection !== collection
  ) {
    return undefined;
  }
  const [first, ...rest] = source.command.pipeline;
  return first !== undefined &&
    rest.every((stage) => Object.keys(stage).length === 1 && Object.hasOwn(stage, '$limit'))
    ? Reflect.get(first, '$match')
    : undefined;
}

/**
 * The operations of the migration before the one that stopped, and whether a run skips an operation
 * whose check shows it already ran, which it does unless its caller turns postchecks or idempotency
 * checks off.
 */
interface Ran {
  readonly operations: readonly AnyMongoMigrationOperation[];
  readonly skips: boolean;
}

/**
 * The sentence that says to run the command again, and what a re-run does with the operations
 * that ran before the one that stopped: those whose check shows they ran are skipped, and one with
 * no check, such as a copy in a dataTransform, runs again.
 */
function rerunText(runAgain: string, before: Ran): string {
  if (!before.skips) {
    return `${runAgain}. With postchecks or idempotency checks turned off, a run skips no operation, so each operation that already ran runs again.`;
  }
  return before.operations.some((operation) => operation.postcheck.length === 0)
    ? `${runAgain}. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again.`
    : `${runAgain}; operations that already ran are skipped.`;
}

function validatorSetBy(op: MongoMigrationPlanOperation): CollModCommand | undefined {
  const step = op.execute.find(({ command }) => command instanceof CollModCommand)?.command;
  return step instanceof CollModCommand && step.validator !== undefined ? step : undefined;
}

/** The BSON types a property schema's `bsonType` allows, or `undefined` when it names none. */
function allowedBsonTypes(schema: unknown): ReadonlySet<string> | undefined {
  const types = propertyBsonTypesOf(schema);
  return types.length === 0 ? undefined : new Set(types);
}

interface DocumentField {
  readonly type: string;
  readonly value: unknown;
}

/** The fields an object schema requires and declares, and whether it allows any other. */
type FieldsShape = Pick<ValidatorDocumentShape, 'required' | 'properties' | 'closed'>;

/** The shape of a property schema that describes an embedded document, such as a value object. */
function nestedShapeOf(schema: unknown): FieldsShape | undefined {
  if (typeof schema !== 'object' || schema === null) return undefined;
  const properties: unknown = Reflect.get(schema, 'properties');
  const required: unknown = Reflect.get(schema, 'required');
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    return undefined;
  }
  return {
    properties: { ...properties },
    required: Array.isArray(required)
      ? required.filter((name): name is string => typeof name === 'string')
      : [],
    closed: Reflect.get(schema, 'additionalProperties') === false,
  };
}

/** Why a document does not fit a validator, and whether it is a field the validator cannot check, which no change of the document fixes. */
interface DocumentProblem {
  readonly text: string;
  readonly uncheckable: boolean;
}

function problemsAgainst(
  fields: ReadonlyMap<string, DocumentField>,
  shape: FieldsShape,
  path: string,
): readonly DocumentProblem[] {
  const named = (field: string) => JSON.stringify(`${path}${field}`);
  const unreadable = (field: string) =>
    field === '_id' ? undefined : unrewritableFieldNameReason(field);
  const unchecked = [...fields.keys()].flatMap((field) => {
    const reason = unreadable(field);
    return reason === undefined
      ? []
      : [`has ${named(field)}, which the new validator cannot check: ${reason}`];
  });
  const missing = shape.required
    .filter((field) => !fields.has(field))
    .map((field) => `has no ${named(field)}`);
  const retyped = [...fields].flatMap(([field, { type }]) => {
    if (unreadable(field) !== undefined) return [];
    const allowed = allowedBsonTypes(shape.properties[field]);
    return allowed === undefined || allowed.has(type)
      ? []
      : [
          `holds a value of type ${type} in ${named(field)}, which the new validator does not allow there`,
        ];
  });
  const outsideEnum = [...fields].flatMap(([field, { value }]) => {
    const allowed: unknown = Reflect.get(Object(shape.properties[field]), 'enum');
    return !Array.isArray(allowed) ||
      allowed.some((member) => canonicalize(member) === canonicalize(value))
      ? []
      : [
          `holds ${mongoshText(value)} in ${named(field)}, a value the new validator does not allow there`,
        ];
  });
  const undeclared = shape.closed
    ? [...fields.keys()]
        .filter(
          (field) => !Object.hasOwn(shape.properties, field) && unreadable(field) === undefined,
        )
        .map((field) => `has ${named(field)}, a field the new validator does not name`)
    : [];
  return [
    ...unchecked.map((text) => ({ text, uncheckable: true })),
    ...[...missing, ...retyped, ...outsideEnum, ...undeclared].map((text) => ({
      text,
      uncheckable: false,
    })),
  ];
}

/**
 * The root model or variant of a validator a document is read against: the variant whose
 * discriminator value the document holds, or else the one it fits best.
 */
function shapeOfDocument(
  fields: ReadonlyMap<string, DocumentField>,
  shapes: readonly ValidatorDocumentShape[],
): ValidatorDocumentShape | undefined {
  const selected = shapes.filter(
    ({ discriminator }) =>
      discriminator !== undefined &&
      canonicalize(fields.get(discriminator.field)?.value) === canonicalize(discriminator.value),
  );
  return (selected.length > 0 ? selected : shapes).reduce<ValidatorDocumentShape | undefined>(
    (best, shape) =>
      best === undefined ||
      problemsAgainst(fields, shape, '').length < problemsAgainst(fields, best, '').length
        ? shape
        : best,
    undefined,
  );
}

function joinedList(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

/**
 * The `--backfill` statements that let the user choose values for the fields a change makes
 * required, one for each field the planner would accept the statement for, as its rewrite refusals
 * and stored name rules say; and each such field as `rowsWithoutValue`, from which the caller gives
 * the steps that plan the change with them. A field only new variants require gets its value in
 * the update of the discriminator's backfill, or later by its own.
 */
function backfillAdvice(
  contract: MongoContract,
  lacking: { readonly collection: string; readonly documents: ReadonlyMap<string, number> },
  touched: TouchedFields,
  rewriteCollection: RewriteCollection,
  position: { readonly operationIndex: number; readonly renamed: ReadonlySet<string> },
): {
  readonly sentences: readonly string[];
  readonly rowsWithoutValue: readonly RowsWithoutValue[];
} {
  const lackingFields = [...lacking.documents.keys()].filter(
    (field) => !position.renamed.has(field),
  );
  const accepted = backfillStatements(
    contract,
    lacking.collection,
    lackingFields.filter((field) => !touched.ofNewVariants.has(field)),
    touched.keys,
    rewriteCollection,
  );
  if (accepted.length === 0) return { sentences: [], rowsWithoutValue: [] };
  const statements = [...new Set(accepted.map(({ statement }) => `--backfill ${statement}`))];
  const subjects = new Map(
    accepted.map(({ stored, subject }) => [
      migrationSubjectKey(subject),
      { subject, documents: lacking.documents.get(stored) ?? 0 },
    ]),
  );
  return {
    sentences: [
      `To give ${quotedList(accepted.map(({ stored }) => stored))} values you choose, plan the change with ${statements.join(' ')}, as the steps to take describe.`,
      ...newVariantFieldsAdvice(
        contract,
        lacking.collection,
        lackingFields.flatMap((field) => {
          const discriminator = touched.ofNewVariants.get(field);
          return discriminator === undefined ? [] : [{ field, discriminator }];
        }),
        accepted,
      ),
    ],
    rowsWithoutValue: [...subjects.values()].map(({ subject, documents }) => ({
      field: subject,
      reason: 'newField',
      rows: documents,
      operationIndex: position.operationIndex,
    })),
  };
}

/**
 * How fields that only new variants require get values: the update of the discriminator's
 * `--backfill` sets them where it gives a variant's value, or they stay optional until a later
 * change, when their variant has documents, makes them required with their own `--backfill`.
 */
function newVariantFieldsAdvice(
  contract: MongoContract,
  collection: string,
  fields: readonly { readonly field: string; readonly discriminator: ValidatorDiscriminator }[],
  accepted: readonly { readonly stored: string; readonly statement: string }[],
): readonly string[] {
  const [first] = fields;
  const discriminatorBackfill =
    first === undefined
      ? undefined
      : accepted.find(({ stored }) => stored === first.discriminator.field);
  if (first === undefined || discriminatorBackfill === undefined) return [];
  const values = [...new Set(fields.map(({ discriminator }) => discriminator.value))];
  const where = values.map((value) => {
    const named = fields.filter(({ discriminator }) => discriminator.value === value);
    return `${quotedList(named.map(({ field }) => field))} in the documents it gives value ${JSON.stringify(value)}`;
  });
  const example = fields
    .filter(({ discriminator }) => discriminator.value === first.discriminator.value)
    .map(({ field }) => `${field}: <value>`);
  const later = fields.flatMap(({ field }) => {
    const subject = fieldStoredAt(contract, collection, field);
    return subject.kind === 'field' ? [`--backfill ${fieldStatementText(contract, subject)}`] : [];
  });
  const them = fields.length === 1 ? 'it' : 'them';
  return [
    `The update you write for --backfill ${discriminatorBackfill.statement} can also set ${joinedList(where)}, such as { $set: { ${first.discriminator.field}: ${JSON.stringify(first.discriminator.value)}, ${example.join(', ')} } }.`,
    `Or keep ${quotedList(fields.map(({ field }) => field))} optional until a later change, which can make ${them} required${later.length === 0 ? '' : ` with ${later.join(' ')}`}.`,
  ];
}

/**
 * The fields and nested keys, by their dotted stored paths such as `home.line1`, to which a rename
 * of the plan gives its new name in `collection`. Such a field was required under its old name, so
 * a document without it lacked the old one too: it needs fixing, not a `--backfill`.
 */
function renamedInto(
  operations: readonly AnyMongoMigrationOperation[],
  collection: string,
): ReadonlySet<string> {
  return new Set(
    operations.flatMap((operation): readonly string[] => {
      if (!isMongoDmlOperation(operation)) return [];
      const rewrite = operation.meta?.rewrite;
      if (rewrite?.kind === 'renameStoredKey') {
        if (rewrite.collection !== collection) return [];
        const parsed = storedKeyPath(rewrite.field, rewrite.path);
        if (!parsed.ok) return [];
        return [[rewrite.field, ...keysOf(parsed.value).slice(0, -1), rewrite.to].join('.')];
      }
      const renamed = fieldRewriteOf(operation);
      if (renamed === undefined || renamed.collection !== collection) return [];
      const names: unknown = Reflect.get(renamed.command.update, '$rename');
      return isRecord(names)
        ? Object.values(names).filter((name): name is string => typeof name === 'string')
        : [];
    }),
  );
}

/** The `--backfill` statement of a nested key, by the field of a value object or an embedded model stored there, and that field, when the planner would accept it. */
function nestedBackfillStatement(
  contract: MongoContract,
  collection: string,
  key: RequiredKey,
  rewriteCollection: RewriteCollection,
): { readonly statement: string; readonly subject: MigrationSubject } | undefined {
  const parsed = storedKeyPath(key.field, key.path);
  if (!parsed.ok) return undefined;
  const names = [
    key.field,
    ...parsed.value.path.steps.flatMap((step) => (step.kind === 'member' ? [step.name] : [])),
  ];
  if (names.some((name) => unrewritableKeyReason(name) !== undefined)) return undefined;
  const found = storedKeyFieldAt(contract, { collection, ...key });
  if (found === undefined) return undefined;
  const refusals = rewriteRefusals(
    {
      kind: 'fillStoredKey',
      collection,
      field: key.field,
      variant: found.place.variant,
      model: found.place.model,
      storedKey: { key: found.text, together: [] },
      keepAdvice: undefined,
      statement: undefined,
    },
    contract,
    rewriteCollection,
    undefined,
  );
  return refusals.length === 0 ? { statement: found.text, subject: found.subject } : undefined;
}

/** The `--backfill` statement of each of `fields` the planner would accept it for, with the field's stored name. */
function backfillStatements(
  contract: MongoContract,
  collection: string,
  fields: readonly string[],
  keys: ReadonlyMap<string, RequiredKey>,
  rewriteCollection: RewriteCollection,
): readonly {
  readonly stored: string;
  readonly statement: string;
  readonly subject: MigrationSubject;
}[] {
  return fields.flatMap((stored) => {
    const key = keys.get(stored);
    if (key !== undefined) {
      const found = nestedBackfillStatement(contract, collection, key, rewriteCollection);
      return found === undefined ? [] : [{ stored, ...found }];
    }
    if (unrewritableFieldNameReason(stored) !== undefined) return [];
    const field = fieldStoredAt(contract, collection, stored);
    if (field.kind !== 'field') return [];
    const model = { namespaceId: field.namespaceId, model: field.model };
    const refusals = rewriteRefusals(
      {
        kind: 'backfill',
        collection,
        field: stored,
        variant: selectedVariantOf(contract.domain, model),
        model,
        storedKey: undefined,
        keepAdvice: undefined,
        statement: undefined,
      },
      contract,
      rewriteCollection,
      undefined,
    );
    return refusals.length === 0
      ? [{ stored, statement: fieldStatementText(contract, field), subject: field }]
      : [];
  });
}

/** How to change documents by hand while the old validator, which may reject their new shape, is in place. */
function byHandAdvice(collection: string, source: OperationSource): string {
  const ways =
    source === 'appMigration'
      ? "with a dataTransform in the migration's migration.ts, or in mongosh"
      : 'in mongosh';
  return `The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them ${ways} with an update command that sets bypassDocumentValidation: true, such as db.runCommand({ update: ${JSON.stringify(collection)}, updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true }).`;
}

const ANY_VALUE = canonicalize({});

/** A key inside a root field's value that a validator change makes required: the root field, and the JSONPath from its value to the key. */
interface RequiredKey {
  readonly field: string;
  readonly path: string;
  readonly steps: readonly JsonPathStep[];
}

/** What a validator change touches: the fields and nested keys it makes required, each by its dotted stored path such as `home.seen`, and the fields whose accepted values it changes. */
interface TouchedFields {
  readonly requires: readonly string[];
  readonly retypes: readonly string[];
  /** Each nested key of `requires`, by its dotted path. */
  readonly keys: ReadonlyMap<string, RequiredKey>;
  /**
   * Each field of `requires` that only variants new to the collection require, with the
   * discriminator of the first such variant. Its documents become that variant only when they get
   * its discriminator value, so no `--backfill` of the field has documents to fill yet.
   */
  readonly ofNewVariants: ReadonlyMap<string, ValidatorDiscriminator>;
  /** The fields whose list elements the new validator accepts only as objects. */
  readonly objectLists: ReadonlySet<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object schemas a property schema accepts: itself, or the branches of its `oneOf` or `anyOf`. */
function objectSchemasOf(schema: unknown): readonly Record<string, unknown>[] {
  if (!isRecord(schema)) return [];
  if (isRecord(schema['properties'])) return [schema];
  return [schema['oneOf'], schema['anyOf']]
    .flatMap((branches) => (Array.isArray(branches) ? branches : []))
    .flatMap(objectSchemasOf);
}

/** The element schema a property schema gives a list, itself or through its `oneOf` or `anyOf` branches. */
function itemsOf(schema: unknown): unknown {
  if (!isRecord(schema)) return undefined;
  if (schema['items'] !== undefined) return schema['items'];
  return [schema['oneOf'], schema['anyOf']]
    .flatMap((branches) => (Array.isArray(branches) ? branches : []))
    .map(itemsOf)
    .find((items) => items !== undefined);
}

function requiredOf(schema: Record<string, unknown>): ReadonlySet<string> {
  const required = schema['required'];
  return new Set(Array.isArray(required) ? required.filter((key) => typeof key === 'string') : []);
}

/** The keys below a property that the new schema requires and the old one, which also describes the objects there, did not. A union of object schemas is not compared. */
function nestedRequiredKeys(
  before: unknown,
  after: unknown,
  steps: readonly JsonPathStep[],
): readonly (readonly JsonPathStep[])[] {
  const [objectBefore, ...otherBefore] = objectSchemasOf(before);
  const [objectAfter, ...otherAfter] = objectSchemasOf(after);
  const inObjects =
    objectBefore === undefined ||
    objectAfter === undefined ||
    otherBefore.length > 0 ||
    otherAfter.length > 0
      ? []
      : [
          ...[...requiredOf(objectAfter)]
            .filter((key) => !requiredOf(objectBefore).has(key))
            .map((key): readonly JsonPathStep[] => [...steps, { kind: 'member', name: key }]),
          ...Object.entries(isRecord(objectAfter['properties']) ? objectAfter['properties'] : {})
            .filter(
              ([key]) =>
                isRecord(objectBefore['properties']) &&
                Object.hasOwn(objectBefore['properties'], key),
            )
            .flatMap(([key, schema]) =>
              nestedRequiredKeys(Reflect.get(objectBefore['properties'] ?? {}, key), schema, [
                ...steps,
                { kind: 'member', name: key },
              ]),
            ),
        ];
  const itemsBefore = itemsOf(before);
  const itemsAfter = itemsOf(after);
  return [
    ...inObjects,
    ...(itemsBefore === undefined || itemsAfter === undefined
      ? []
      : nestedRequiredKeys(itemsBefore, itemsAfter, [...steps, { kind: 'wildcard' }])),
  ];
}

/**
 * The fields a validator change makes required, and those whose accepted values it changes, each
 * kind of document compared with the same kind under the validator the collection has. Inside a field both validators describe, a
 * key of its objects or list elements that the change makes required is named by its dotted path. A kind the collection's validator does not describe is not
 * compared; with no validator, every field it requires is new.
 */
function fieldsTouched(before: unknown, after: unknown): TouchedFields {
  const shapesBefore = validatorDocumentShapesOf(before);
  const requires = new Set<string>();
  const retypes = new Set<string>();
  const keys = new Map<string, RequiredKey>();
  const ofOldKinds = new Set<string>();
  const ofNewVariants = new Map<string, ValidatorDiscriminator>();
  const objectLists = new Set<string>();
  const rootsAfter = validatorRootShapesOf(after);
  for (const shape of validatorDocumentShapesOf(after)) {
    const same = shapesBefore.length === 0 ? undefined : sameKindOfDocumentIn(shapesBefore, shape);
    if (shapesBefore.length > 0 && same === undefined) continue;
    const previous: Pick<ValidatorDocumentShape, 'required' | 'properties'> = same?.shape ?? {
      required: [],
      properties: {},
    };
    const ownedByRoot = new Set([
      ...(rootsAfter[shape.rootIndex]?.required ?? []),
      ...(shape.discriminator === undefined ? [] : [shape.discriminator.field]),
    ]);
    for (const field of shape.required) {
      if (field === '_id' || previous.required.includes(field)) continue;
      requires.add(field);
      if (
        same?.matchedBy === 'root' &&
        shape.discriminator !== undefined &&
        !ownedByRoot.has(field)
      ) {
        if (!ofNewVariants.has(field)) ofNewVariants.set(field, shape.discriminator);
      } else {
        ofOldKinds.add(field);
      }
    }
    for (const [field, schema] of Object.entries(shape.properties)) {
      const items = itemsOf(schema);
      if (isRecord(items) && isRecord(items['properties'])) objectLists.add(field);
      if (!Object.hasOwn(previous.properties, field)) continue;
      const schemaBefore = previous.properties[field];
      const canonical = canonicalize(schema);
      if (canonicalize(schemaBefore) !== canonical && canonical !== ANY_VALUE) retypes.add(field);
      for (const steps of nestedRequiredKeys(schemaBefore, schema, [])) {
        const names = steps.flatMap((step) => (step.kind === 'member' ? [step.name] : []));
        const dotted = [field, ...names].join('.');
        requires.add(dotted);
        keys.set(dotted, { field, path: jsonPathText(steps), steps });
      }
    }
  }
  return {
    requires: [...requires].sort(),
    retypes: [...retypes].filter((field) => !requires.has(field)).sort(),
    keys,
    ofNewVariants: new Map([...ofNewVariants].filter(([field]) => !ofOldKinds.has(field))),
    objectLists,
  };
}

function quotedList(fields: readonly string[]): string {
  const quoted = fields.map((field) => JSON.stringify(field));
  return quoted.length <= 1
    ? quoted.join('')
    : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

/** What a document holds at the objects a required key's steps lead to: an object without the key, or a list element that is not an object. */
function keyFindingsOf(
  value: unknown,
  steps: readonly JsonPathStep[],
): ReadonlySet<'lacks' | 'notObject'> {
  const [step, ...rest] = steps;
  if (step === undefined) return new Set();
  if (step.kind === 'wildcard') {
    if (!Array.isArray(value)) return new Set();
    return new Set(
      value.flatMap((element): ('lacks' | 'notObject')[] =>
        rest[0]?.kind === 'member' && !isRecord(element)
          ? ['notObject']
          : [...keyFindingsOf(element, rest)],
      ),
    );
  }
  if (!isRecord(value)) return new Set();
  if (!Object.hasOwn(value, step.name)) return new Set(rest.length === 0 ? ['lacks'] : []);
  return keyFindingsOf(value[step.name], rest);
}

/**
 * Of the nested keys a validator change makes required, those the document shown lacks, and the
 * fields whose list elements must be objects, or hold keys the change requires, that hold an
 * element that is not an object.
 */
function nestedFindings(
  touched: TouchedFields,
  shown: ReadonlyMap<string, DocumentField>,
): { readonly lacking: readonly string[]; readonly notObjects: readonly string[] } {
  const lacking: string[] = [];
  const notObjects = new Set<string>();
  for (const [dotted, key] of touched.keys) {
    const findings = keyFindingsOf(shown.get(key.field)?.value, key.steps);
    if (findings.has('lacks')) lacking.push(dotted);
    if (findings.has('notObject')) notObjects.add(key.field);
  }
  for (const field of touched.objectLists) {
    const value = shown.get(field)?.value;
    if (Array.isArray(value) && value.some((element) => !isRecord(element))) notObjects.add(field);
  }
  return { lacking, notObjects: [...notObjects].sort() };
}

/**
 * What a validator change touches, in words: `This validator change makes "plan" required.` Only
 * what the document shown breaks is named: the fields and nested keys it lacks, and the fields it
 * holds whose accepted values change.
 */
function touchedSentence(
  touched: TouchedFields,
  shown: ReadonlyMap<string, DocumentField>,
): string {
  const lackingNested = new Set(nestedFindings(touched, shown).lacking);
  const lacking = touched.requires.filter((field) =>
    touched.keys.has(field) ? lackingNested.has(field) : !shown.has(field),
  );
  const retypes = touched.retypes.filter((field) => shown.has(field));
  const parts = [
    ...(lacking.length === 0 ? [] : [`makes ${quotedList(lacking)} required`]),
    ...(retypes.length === 0
      ? []
      : [`changes what ${quotedList(retypes)} ${retypes.length === 1 ? 'accepts' : 'accept'}`]),
  ];
  return parts.length === 0 ? '' : `This validator change ${parts.join(' and ')}. `;
}

const MONGO_UNAUTHORIZED = 13;

/**
 * The failure for a rewrite or a copy that skips validation when the database user lacks the
 * `bypassDocumentValidation` action, as a `readWrite` user on a hosted cluster does.
 */
function bypassValidationRefusal(
  op: MongoDmlOperation,
  plan: MongoQueryPlan,
  error: unknown,
  before: Ran,
): ResultWithAdvice | undefined {
  const skipsValidation =
    (plan.command instanceof RawUpdateManyCommand || plan.command instanceof RawAggregateCommand) &&
    plan.command.bypassDocumentValidation === true;
  if (!skipsValidation) return undefined;
  if (typeof error !== 'object' || error === null) return undefined;
  if (Reflect.get(error, 'code') !== MONGO_UNAUTHORIZED) return undefined;
  const codeName: unknown = Reflect.get(error, 'codeName');
  return runnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${op.id} failed: the database user may not skip document validation`,
    {
      why: `Rewriting or copying documents to fit the new schema skips document validation, because the old validator rejects the new shape. MongoDB refused it with error ${MONGO_UNAUTHORIZED} (${String(codeName)}). Grant the user the bypassDocumentValidation action on the database, for example with the dbAdmin or restore role.`,
      advice: { withRerun: rerunText('Then run the command again', before) },
      meta: {
        operationId: op.id,
        mongoCode: MONGO_UNAUTHORIZED,
        codeName,
      },
    },
  );
}

/**
 * Compares the policies a caller checked with those the database's config records, before the run's
 * first operation. The application space's signature is later written only while they still hold.
 */
export async function checkDatabasePolicies(
  prismaCollectionOps: PrismaCollectionOperations,
  checked: DatabasePolicies,
): Promise<Result<void, MongoMigrationRunnerFailure>> {
  const comparison = compareDatabasePolicies(
    await prismaCollectionOps.readDatabaseConfig(),
    checked,
  );
  switch (comparison.kind) {
    case 'held':
      return okVoid();
    case 'moved':
      return notOk(
        withDatabaseUnchanged(databasePoliciesMovedFailure(checked, comparison.found), true),
      );
    case 'unreadable':
      throw policiesCorrupt(prismaCollectionOps, comparison.why);
  }
}

function policiesCorrupt(prismaCollectionOps: PrismaCollectionOperations, why: string) {
  return errorDatabasePoliciesCorrupt({
    why,
    databaseConfigLocation: prismaCollectionOps.databaseConfigLocation,
  });
}

const MONGO_CONVERSION_FAILURE = 241;

/**
 * Server error codes that do not show whether the command finished: it may have run to its end, or
 * may still be running. They are the codes that the MongoDB driver treats as retryable: a lost
 * connection, a change of the primary, or a timeout.
 */
const CODES_WITHOUT_OUTCOME: ReadonlySet<number> = new Set([
  6, // HostUnreachable
  7, // HostNotFound
  89, // NetworkTimeout
  91, // ShutdownInProgress
  134, // ReadConcernMajorityNotAvailableYet
  189, // PrimarySteppedDown
  262, // ExceededTimeLimit
  9001, // SocketException
  10107, // NotWritablePrimary
  11600, // InterruptedAtShutdown
  11602, // InterruptedDueToReplStateChange
  13435, // NotPrimaryNoSecondaryOk
  13436, // NotPrimaryOrSecondary
]);

/** The innermost cause MongoDB gives in an error's message, without its closing period. */
function mongoErrorText(error: object): string {
  const message = String(Reflect.get(error, 'message'));
  return (message.split(' :: caused by :: ').at(-1) ?? message).replace(/\.+$/, '');
}

/** The field of the destination contract a collection stores under `storedName`, or the storage name when no model declares it. */
function fieldStoredAt(
  contract: MongoContract,
  collection: string,
  storedName: string,
): MigrationSubject {
  const field = modelFieldStoredAs(contract.domain, collection, storedName);
  return field === undefined
    ? { kind: 'storage', name: `${collection}.${storedName}` }
    : { kind: 'field', ...field, namespaceId: asNamespaceId(field.namespaceId) };
}

const MONGO_DUPLICATE_KEY = 11000;
const NAMESPACE_NOT_FOUND = 26;
const NAMESPACE_EXISTS = 48;
const QUERY_PLAN_KILLED = 175;
const CURSOR_NOT_FOUND = 43;
const CURSOR_KILLED = 237;

/** The MongoDB server's codes for what another command bringing Prisma's own collections up to date at the same time causes: a document it inserted first, a collection it created first, and a collection it dropped while this command read it. */
const CONCURRENT_PRISMA_CONTRACT_SPACE_CODES: ReadonlySet<unknown> = new Set([
  MONGO_DUPLICATE_KEY,
  NAMESPACE_EXISTS,
  QUERY_PLAN_KILLED,
  CURSOR_NOT_FOUND,
  CURSOR_KILLED,
]);

/** What a user can do about a MongoDB error that stopped a rewrite, when the error says. */
function rewriteErrorAdvice(
  mongoCode: number,
  reason: string,
  before: Ran,
): Required<Pick<FailureWithAdvice, 'why' | 'advice'>> | undefined {
  if (mongoCode !== MONGO_DUPLICATE_KEY) return undefined;
  const index = /index: (\S+)/.exec(reason)?.[1];
  const named = index === undefined ? 'a unique index' : `unique index ${JSON.stringify(index)}`;
  const fix = 'Change or remove the documents that would collide';
  return {
    why: `The rewrite would give two documents the same value under ${named}.`,
    advice: {
      withRerun: rerunText(`${fix}, then run the command again`, before),
      withoutRerun: `${fix}.`,
    },
  };
}

/**
 * The failure when MongoDB cannot build a unique index because two documents hold the same value
 * of its keys, as documents without the field all hold `null`. The build changes nothing.
 */
/** The fields of a duplicate key MongoDB reports, when every one of them is `null` or missing. */
function nullKeyFields(error: object): readonly string[] {
  const keyValue: unknown = Reflect.get(error, 'keyValue');
  if (typeof keyValue !== 'object' || keyValue === null) return [];
  const entries = Object.entries(keyValue);
  return entries.length > 0 && entries.every(([, value]) => value === null)
    ? entries.map(([field]) => field)
    : [];
}

function isDuplicateKeyError(error: unknown): error is object {
  return (
    typeof error === 'object' &&
    error !== null &&
    Reflect.get(error, 'code') === MONGO_DUPLICATE_KEY
  );
}

function indexBuildFailure(
  op: MongoMigrationPlanOperation,
  command: CreateIndexCommand,
  error: object,
  backfill: (fields: readonly string[]) => readonly string[],
  before: Ran,
): ResultWithAdvice {
  const reason = mongoErrorText(error);
  const duplicate = /dup key: (\{.*\})/.exec(reason)?.[1];
  const index = command.name ?? defaultMongoIndexName(command.keys);
  const lacking = nullKeyFields(error);
  const statements = backfill(lacking);
  const slots =
    statements.length === 0
      ? ''
      : ` Under migration plan, ${statements.join(' ')} writes a slot to give each document its own value.`;
  const fix = 'Give each document its own value of the indexed fields, or remove the duplicates';
  return runnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${op.id} failed: the unique index ${index} cannot be built, because two documents in collection ${command.collection} hold the same value${duplicate === undefined ? '' : ` ${duplicate}`}`,
    {
      why:
        lacking.length === 0
          ? 'A document without the field counts as holding null.'
          : `The documents that collide lack ${quotedList(lacking)} or hold null in ${lacking.length === 1 ? 'it' : 'them'}, and a document without the field counts as holding null.`,
      advice: {
        withRerun: `${rerunText(`${fix}, then run the command again`, before)}${slots}`,
        withoutRerun: `${fix}.${slots}`,
      },
      meta: {
        operationId: op.id,
        mongoCode: MONGO_DUPLICATE_KEY,
        index,
        collection: command.collection,
        ...(duplicate === undefined ? {} : { duplicateKey: duplicate }),
      },
    },
  );
}

const MONGO_DOCUMENT_VALIDATION = 121;

/** Where a data operation runs: its index in the migration's operations, the destination contract, and those operations. */
interface DmlPosition {
  readonly operationIndex: number;
  /** Where the operation comes from, which decides whether the advice can name a migration.ts. */
  readonly source: OperationSource;
  readonly contract: MongoContract;
  readonly plan: readonly AnyMongoMigrationOperation[];
  /** See {@link Ran.skips}. */
  readonly skips: boolean;
  /** Whether the operation is the Prisma contract space's, whose thrown errors {@link prismaContractSpaceThrownFailure} reads. */
  readonly prismaContractSpace: boolean;
}

/** The operations of `position`'s migration before index `end`. */
function ranBefore(
  position: Pick<DmlPosition, 'operationIndex' | 'plan' | 'skips'>,
  end = position.operationIndex,
): Ran {
  return { operations: position.plan.slice(0, end), skips: position.skips };
}

/** The collection a raw aggregate's `$merge` or `$out` stage writes into, with its database when the stage names one. */
interface CopyTarget {
  readonly stage: '$merge' | '$out';
  readonly collection: string;
  readonly database: string | undefined;
}

function namespaceTarget(stage: CopyTarget['stage'], into: unknown): CopyTarget | undefined {
  if (typeof into === 'string') return { stage, collection: into, database: undefined };
  if (typeof into !== 'object' || into === null) return undefined;
  const coll: unknown = Reflect.get(into, 'coll');
  const db: unknown = Reflect.get(into, 'db');
  return typeof coll === 'string'
    ? { stage, collection: coll, database: typeof db === 'string' ? db : undefined }
    : undefined;
}

function copyTargetOf({ command }: MongoQueryPlan): CopyTarget | undefined {
  if (command instanceof AggregateCommand) {
    const last = command.pipeline.at(-1);
    return last instanceof MongoMergeStage ? namespaceTarget('$merge', last.into) : undefined;
  }
  if (!(command instanceof RawAggregateCommand)) return undefined;
  for (const stage of command.pipeline) {
    const merge: unknown = Reflect.get(stage, '$merge');
    if (merge !== undefined) {
      return namespaceTarget(
        '$merge',
        typeof merge === 'object' && merge !== null && Object.hasOwn(merge, 'into')
          ? Reflect.get(merge, 'into')
          : merge,
      );
    }
    const out: unknown = Reflect.get(stage, '$out');
    if (out !== undefined) return namespaceTarget('$out', out);
  }
  return undefined;
}

/** Whether an aggregate reads `collection` of the migration's database: it runs on it, or a stage names it, as `$unionWith` and `$lookup` do. */
function readsCollection({ collection: runsOn, command }: MongoQueryPlan, collection: string) {
  const named = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(named);
    if (typeof value !== 'object' || value === null) return false;
    return Object.entries(value).some(
      ([key, inner]) =>
        key !== '$out' &&
        key !== '$merge' &&
        ((SOURCE_COLLECTION_KEYS.includes(key) && inner === collection) || named(inner)),
    );
  };
  return (
    runsOn === collection || (command instanceof RawAggregateCommand && named(command.pipeline))
  );
}

/** Where a stage names a collection that it reads: `$lookup` and `$graphLookup` in `from`, `$unionWith` as its value or in `coll`. */
const SOURCE_COLLECTION_KEYS: readonly string[] = ['from', 'coll', '$unionWith'];

/** What to record when `plan` is sent; `undefined` when it has no `$out` or `$merge`. */
function copyStartedBy(plan: MongoQueryPlan): SentCopy | undefined {
  const target = copyTargetOf(plan);
  return target === undefined
    ? undefined
    : {
        stage: target.stage,
        runsOn: plan.collection,
        into:
          target.database === undefined
            ? target.collection
            : `${target.database}.${target.collection}`,
        readsTarget: !readsCollection(plan, target.collection)
          ? 'no'
          : target.database === undefined
            ? 'yes'
            : 'ifSameDatabase',
        confirmedOutcome: undefined,
      };
}

/**
 * The copy sent by the operation at which the apply stopped, when a second run of it can write the
 * same documents again. `error` is what was thrown; without one, the operation returned a failure. A
 * write-concern error on `$out` means that the primary ran it to its end; on `$merge`, which writes
 * as it goes, it does not.
 */
function copyUnsafeToRepeatOf(
  progress: Readonly<ApplyProgress>,
  error: unknown,
  skips: boolean,
): CopyUnsafeToRepeat | undefined {
  const { operations, finished, sentCopy } = progress;
  const operation = operations[finished];
  if (
    operation === undefined ||
    sentCopy === undefined ||
    copyTargetOfTransform(operation) === undefined
  ) {
    return undefined;
  }
  const copy = unionCopyOf(operation);
  const removals =
    copy === undefined ? [] : pendingRemovals(progress, finished, copy).map(({ id }) => id);
  const unconfirmed = typeof error === 'object' && error !== null && isWriteConcernError(error);
  return {
    operationId: operation.id,
    sentCopy,
    outcome:
      sentCopy.confirmedOutcome ??
      (!unconfirmed
        ? 'noAnswer'
        : sentCopy.stage === '$out'
          ? 'finishedOnPrimary'
          : 'writeConcernFailed'),
    move:
      copy === undefined || removals.length === 0
        ? undefined
        : { copy, counts: progress.copyCounts.get(finished), removals },
    nextRunChecks: skips && hasCheck(operation),
  };
}

/** What the next run repeats of the finished operations. A move whose copied documents are already removed from the source copies nothing when it is repeated, so it goes into `others`. */
function nextRunRepeatsOf(
  progress: Readonly<ApplyProgress>,
  stoppedAtOperation: boolean,
  skips: boolean,
): NextRunRepeats {
  const { operations, finished } = progress;
  const copies: NextRunRepeats['otherCopies'][number][] = [];
  const others: string[] = [];
  const withoutCheck: string[] = [];
  for (const [index, operation] of operations.slice(0, finished).entries()) {
    if (!hasCheck(operation)) withoutCheck.push(operation.id);
    else if (skips) continue;
    const move = unionCopyOf(operation);
    if (move !== undefined && removalIndexesOf(operations, index, move) !== undefined) {
      if (pendingRemovals(progress, index, move).length === 0) others.push(operation.id);
      continue;
    }
    const sentCopy =
      isMongoDmlOperation(operation) && copyTargetOfTransform(operation) !== undefined
        ? operation.run.map(copyStartedBy).find((copy) => copy !== undefined)
        : undefined;
    if (sentCopy !== undefined) copies.push({ operationId: operation.id, copy: sentCopy });
    else if (!hasCheck(operation)) others.push(operation.id);
  }
  return {
    movesWithCopiedDocumentsLeft: movesWithCopiedDocumentsLeft(progress, stoppedAtOperation),
    otherCopies: copies,
    othersWithoutCheck: others,
    withoutCheck,
    repeatsAll: !skips && finished > 0,
  };
}

/** What a later operation of the migration does to the validator of the collection a copy writes into, and the name the collection has by then. */
type LaterValidator =
  | { readonly kind: 'replaced' | 'unchecked' | 'removed'; readonly collection: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

/**
 * What a later operation of the migration does to the validator of the collection a copy writes
 * into, following the renames of that collection: unknown for a collection in another database,
 * whose validator the migration's operations do not touch, so the runner cannot tell.
 */
function laterValidator(
  target: CopyTarget,
  later: readonly AnyMongoMigrationOperation[],
): LaterValidator {
  if (target.database !== undefined) return { kind: 'unknown' };
  let collection = target.collection;
  for (const operation of later) {
    if (isMongoDmlOperation(operation)) continue;
    for (const { command } of operation.execute) {
      if (command instanceof RenameCollectionCommand && command.collection === collection) {
        collection = command.to;
      }
      if (
        command instanceof CollModCommand &&
        command.collection === collection &&
        command.validator !== undefined
      ) {
        if (Object.keys(command.validator).length === 0) return { kind: 'removed', collection };
        return {
          kind: checksDocumentsOf(operation, collection, command.validator)
            ? 'replaced'
            : 'unchecked',
          collection,
        };
      }
    }
  }
  return { kind: 'none' };
}

/** Whether `operation` checks, before it runs, that no document of `collection` fails `validator`: a precheck that finds no document matching `{ $nor: [validator] }`. */
function checksDocumentsOf(
  operation: MongoMigrationPlanOperation,
  collection: string,
  validator: Readonly<Record<string, unknown>>,
): boolean {
  const rejected = canonicalize({ $nor: [validator] });
  return operation.precheck.some((check) => {
    const match = noDocumentMatchOf(check, collection);
    return match !== undefined && canonicalize(match) === rejected;
  });
}

const ID_KEEPING_STAGES: readonly string[] = ['$match', '$limit', '$skip', '$sort', '$sample'];

function namesId(path: unknown): boolean {
  return typeof path === 'string' && (path === '_id' || path.startsWith('_id.'));
}

/** The fields that a `$unwind`, `$lookup` or `$geoNear` stage with `body` writes. */
function fieldsWrittenBy(body: unknown): readonly unknown[] {
  const written =
    typeof body === 'object' && body !== null
      ? ['path', 'includeArrayIndex', 'as', 'distanceField', 'includeLocs'].map((option): unknown =>
          Reflect.get(body, option),
        )
      : [body];
  return written.map((field) => (typeof field === 'string' ? field.replace(/^\$/, '') : field));
}

/** Whether a pipeline stage gives each document it passes on the `_id` it read. */
function keepsId(stage: Readonly<Record<string, unknown>>): boolean {
  const [name, ...others] = Object.keys(stage);
  if (name === undefined || others.length > 0) return false;
  if (ID_KEEPING_STAGES.includes(name)) return true;
  const body = stage[name];
  if (name === '$set' || name === '$addFields' || name === '$project') {
    if (typeof body !== 'object' || body === null) return false;
    const included: unknown = name === '$project' ? Reflect.get(body, '_id') : undefined;
    return (
      included === 1 || included === true || !Object.keys(body).some((field) => namesId(field))
    );
  }
  if (name === '$unwind' || name === '$lookup' || name === '$geoNear') {
    return !fieldsWrittenBy(body).some((field) => namesId(field));
  }
  if (name === '$unset') return !(Array.isArray(body) ? body : [body]).some(namesId);
  return false;
}

function hasUpdatePipeline(merge: unknown): boolean {
  return (
    typeof merge === 'object' && merge !== null && Array.isArray(Reflect.get(merge, 'whenMatched'))
  );
}

/** Whether a `$merge` stage writes each document under the `_id` of the source document: it matches on `_id` alone, and no `whenMatched` pipeline updates a matched document. */
function mergesById(merge: unknown): boolean {
  if (typeof merge !== 'object' || merge === null) return true;
  const on: unknown = Reflect.get(merge, 'on');
  const fields = Array.isArray(on) ? on : [on];
  const byId = on === undefined || (fields.length === 1 && fields[0] === '_id');
  return byId && !hasUpdatePipeline(merge);
}

const ID_GIVING_STAGES: readonly string[] = ['$group', '$bucket', '$bucketAuto', '$sortByCount'];

/** Where the `_id` of the documents that leave `stages` comes from: the source document, a stage that gives one, or unknown, since a document without one gets an `_id` that MongoDB makes up when it writes it. */
function idOriginAfter(
  stages: ReadonlyArray<Readonly<Record<string, unknown>>>,
): 'source' | 'stage' | 'unknown' {
  return stages.reduce<'source' | 'stage' | 'unknown'>((origin, stage) => {
    if (keepsId(stage)) return origin;
    return ID_GIVING_STAGES.some((name) => Object.hasOwn(stage, name)) ? 'stage' : 'unknown';
  }, 'source');
}

/**
 * The document the validator rejected, as MongoDB's error names it, and where it is in the copy's
 * source when it has the `_id` of a source document. Left out when that `_id` may belong to no
 * document the user can find: when its origin is unknown, and for a `$merge` that matches on another
 * field, where 8.0 names the document in the target and 9.0 the one the copy sent.
 */
function rejectedDocumentOf(
  error: object,
  command: RawAggregateCommand,
  target: CopyTarget,
): { readonly text: string; readonly findable: boolean } {
  const info: unknown = Reflect.get(error, 'errInfo');
  const id: unknown =
    typeof info === 'object' && info !== null ? Reflect.get(info, 'failingDocumentId') : undefined;
  const unnamed = { text: '', findable: false };
  if (id === undefined) return unnamed;
  const value = mongoshText(id);
  const merge = command.pipeline.find((stage) => Object.hasOwn(stage, '$merge'))?.['$merge'];
  const copying = command.pipeline.filter((stage) =>
    WRITING_STAGES.every((writing) => !Object.hasOwn(stage, writing)),
  );
  const origin = idOriginAfter(copying);
  if (origin === 'unknown') return unnamed;
  if (merge !== undefined && !mergesById(merge)) {
    if (!hasUpdatePipeline(merge)) return unnamed;
    const name =
      target.database === undefined ? target.collection : `${target.database}.${target.collection}`;
    return {
      text: ` MongoDB names the rejected document by the _id ${value} of the document in collection ${name} that the $merge matched or would insert, which need not be the _id of a document in collection ${command.collection}.`,
      findable: false,
    };
  }
  return origin === 'source'
    ? {
        text: ` The rejected document has _id ${value}: find it with db.getCollection(${JSON.stringify(command.collection)}).find({ _id: ${value} }) in mongosh.`,
        findable: true,
      }
    : { text: ` The copy wrote the rejected document with _id ${value}.`, findable: false };
}

/** Whether a `$merge` may write another document than the copy sends: one merged into the document it matches, or, matched on another field than `_id`, one with that document's `_id`. */
function mayChangeDocument(merge: unknown): boolean {
  const whenMatched: unknown =
    typeof merge === 'object' && merge !== null ? Reflect.get(merge, 'whenMatched') : undefined;
  if (whenMatched === 'replace') return !mergesById(merge);
  return whenMatched === undefined || whenMatched === 'merge' || Array.isArray(whenMatched);
}

/** The rules of a `$jsonSchema` validator that MongoDB's error says a document breaks, naming its fields and no value. */
function brokenRulesOf(error: object): readonly string[] {
  const rules: unknown = valueAt(error, ['errInfo', 'details', 'schemaRulesNotSatisfied']);
  if (!Array.isArray(rules)) return [];
  const naming = (names: unknown, say: (fields: string) => string): readonly string[] => {
    const fields = (Array.isArray(names) ? names : [names]).filter(
      (name) => typeof name === 'string',
    );
    return fields.length === 0 ? [] : [say(fields.map((name) => JSON.stringify(name)).join(', '))];
  };
  const wrongValue = (fields: string) => `the validator does not accept its value of ${fields}`;
  return rules.flatMap((rule: unknown) => {
    const name = valueAt(rule, ['operatorName']);
    if (typeof name !== 'string') return [];
    switch (name) {
      case 'required':
        return naming(valueAt(rule, ['missingProperties']), (fields) => `it lacks ${fields}`);
      case 'additionalProperties':
        return [
          ...naming(
            valueAt(rule, ['additionalProperties']),
            (fields) => `it has ${fields}, which the validator does not allow`,
          ),
          ...naming(valueAt(rule, ['failingProperty']), wrongValue),
        ];
      case 'properties': {
        const fields = valueAt(rule, ['propertiesNotSatisfied']);
        return naming(
          Array.isArray(fields)
            ? fields.map((field: unknown) => valueAt(field, ['propertyName']))
            : [],
          wrongValue,
        );
      }
      default:
        return [`it does not meet the validator's ${name}`];
    }
  });
}

function valueAt(value: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (at, key) => (typeof at === 'object' && at !== null ? Reflect.get(at, key) : undefined),
    value,
  );
}

/**
 * What to say of a rejected document that no `_id` identifies: how to list the documents that do
 * not fit, where the copy writes each document as its pipeline sends it, and otherwise the rules
 * that MongoDB says the document breaks. A `$merge` into an existing document gets no query, because
 * 8.0 validates the merged document and 9.0 also the one the copy sends. The query gives a document
 * without an `_id` one, as MongoDB does when it writes it, since a validator that requires `_id`
 * would reject it otherwise. A validator of query operators gets no query either: MongoDB compares
 * its strings by the target's collation, and the query would by the source's.
 */
function unidentifiedDocumentText(
  error: object,
  command: RawAggregateCommand,
  target: CopyTarget,
  source: OperationSource,
): string {
  const merge = command.pipeline.find((stage) => Object.hasOwn(stage, '$merge'))?.['$merge'];
  if (merge !== undefined && mayChangeDocument(merge)) {
    const rules = brokenRulesOf(error);
    return rules.length === 0
      ? ''
      : ` MongoDB rejected a document that the copy writes: ${rules.join('; ')}.`;
  }
  const validatorKind = valueAt(error, ['errInfo', 'details', 'operatorName']);
  if (validatorKind !== undefined && validatorKind !== '$jsonSchema') return '';
  const database =
    target.database === undefined ? 'db' : `db.getSiblingDB(${JSON.stringify(target.database)})`;
  const place = source === 'appMigration' ? '' : ", which is in the migration's ops.json,";
  const collation =
    command.collation === undefined
      ? ''
      : ` with the copy's collation ${JSON.stringify(command.collation)} and`;
  return ` To find the documents that do not fit, in mongosh run the copy's pipeline${place} on collection ${command.collection}${collation} without its last stage, followed by { $set: { _id: { $cond: [{ $eq: [{ $type: "$_id" }, "missing"] }, new ObjectId(), "$_id"] } } } and { $match: { $nor: [${database}.getCollectionInfos({ name: ${JSON.stringify(target.collection)} })[0].options.validator] } }.`;
}

/** Why a copy failed when the validator of its target rejected a document it wrote, and the one change that fits the migration. */
function copyRejectedAdvice(
  target: CopyTarget,
  failure: {
    readonly mongoError: string;
    readonly reason: string;
    readonly document: { readonly text: string; readonly findable: boolean };
    /** See {@link unidentifiedDocumentText}. */
    readonly unidentified: string;
  },
  later: LaterValidator,
  source: OperationSource,
): Required<Pick<FailureWithAdvice, 'why' | 'advice'>> {
  const name =
    target.database === undefined ? target.collection : `${target.database}.${target.collection}`;
  const fitsByBypass =
    source === 'appMigration' && (later.kind === 'replaced' || later.kind === 'removed');
  const document =
    failure.document.text === '' && !fitsByBypass ? failure.unidentified : failure.document.text;
  const adviceWith = (adviseRerun: boolean) => {
    const written =
      target.stage === '$merge'
        ? `Documents the copy wrote before the error stay in collection ${name}${adviseRerun ? ', and the copy runs again on a re-run' : ''}.`
        : `Collection ${name} is as it was: an $out stage replaces it only when the whole pipeline succeeds.`;
    const bypass = `in the migration's migration.ts, add { bypassDocumentValidation: true } as the last argument of the copy's rawAggregate call`;
    const then = adviseRerun ? '; then run the command again' : '';
    const node = adviseRerun
      ? 'run that migration.ts with node; then run the command again'
      : RUN_MIGRATION_TS_TEXT;
    const pipeline = `change the pipeline in the migration's migration.ts so the documents it writes fit the validator; then ${node}`;
    const renamed = (collection: string) =>
      collection === target.collection ? '' : `, as collection ${collection}`;
    const orPipeline = !failure.document.findable
      ? pipeline
      : `fix that document in its source${adviseRerun ? ' and run the command again' : ''}, or ${pipeline}`;
    const advice = (() => {
      if (source !== 'appMigration') {
        const fix = failure.document.findable
          ? 'Fix that document in its source so it fits the validator'
          : 'Fix the documents the copy reads so they fit the validator';
        return `${noMigrationTs(source)}${fix}${then}.`;
      }
      switch (later.kind) {
        case 'replaced':
          return `A later operation of this migration updates the validator of collection ${name}${renamed(later.collection)}: ${bypass}, so that update checks the moved documents. Then ${node}.`;
        case 'unchecked': {
          const updated =
            later.collection === target.collection
              ? name
              : `${name}, as collection ${later.collection},`;
          return `A later operation of this migration updates the validator of collection ${updated} without checking the documents already in it. In the migration's migration.ts, set checkDocuments to true on that update and ${bypass}, so the copy writes under the old validator and that update checks every document, the moved ones too: ${node}. Or ${orPipeline}.`;
        }
        case 'removed':
          return `A later operation of this migration removes the validator of collection ${name}${renamed(later.collection)}: ${bypass}, so the copy does not have to fit the validator that is then removed. Then ${node}.`;
        case 'none':
          return `No later operation of this migration updates the validator of collection ${name}, so ${orPipeline}.`;
        case 'unknown':
          return `If a later validator update checks the documents of collection ${name} against a new validator, ${bypass}, so that update checks the moved documents; then ${node}. Otherwise ${orPipeline}.`;
      }
    })();
    return `${written} ${advice}`;
  };
  return {
    why: `MongoDB error ${failure.mongoError}: ${failure.reason}.${document}`,
    advice: { withRerun: adviceWith(true), withoutRerun: adviceWith(false) },
  };
}

/**
 * Whether `error` is a write-concern error, as the driver reports one: the primary applied the
 * write, then could not confirm it was replicated as asked.
 */
function isWriteConcernError(error: object): boolean {
  if (Reflect.get(error, 'name') === 'MongoWriteConcernError') return true;
  const result: unknown = Reflect.get(error, 'result');
  const reported: unknown = Reflect.get(error, 'writeConcernError');
  return (
    (typeof reported === 'object' && reported !== null) ||
    (typeof result === 'object' &&
      result !== null &&
      typeof Reflect.get(result, 'writeConcernError') === 'object')
  );
}

/** For `withoutRerun`: what can go wrong with documents that an update or a cast had changed before it stopped. */
const UPDATED_DOCUMENTS_TEXT =
  "They may no longer fit the collection's current validator, so updates to them can fail.";

/**
 * How to mend a data operation that MongoDB stopped. `changeText` completes "when it comes from …",
 * as in "the update, change it"; `runText` is the step that writes the ops.json again.
 */
function mongoErrorFixText(changeText: string, source: OperationSource, runText: string): string {
  return source === 'appMigration'
    ? `Fix what MongoDB names; when it comes from ${changeText} in the migration's migration.ts; then ${runText}.`
    : `${noMigrationTs(source)}Fix what MongoDB names in the database.`;
}

/**
 * The failure when a rewrite fails after MongoDB began it: documents it reached may already be
 * rewritten. A planner cast that meets a value `$convert` cannot cast names the field, which the
 * advice reads to offer `--convert`. A data transform's update is the user's own, so its failure
 * never names a type change.
 */
function rewriteFailure(
  op: MongoDmlOperation,
  plan: MongoQueryPlan,
  error: unknown,
  position: DmlPosition,
): ResultWithAdvice | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const mongoCode: unknown = Reflect.get(error, 'code');
  if (typeof mongoCode !== 'number') return undefined;
  const codeName: unknown = Reflect.get(error, 'codeName');
  const mongoError = typeof codeName === 'string' ? `${mongoCode} (${codeName})` : `${mongoCode}`;
  const reason = mongoErrorText(error);
  if (op.operationClass === 'data') {
    const target =
      mongoCode === MONGO_DOCUMENT_VALIDATION && plan.command instanceof RawAggregateCommand
        ? copyTargetOf(plan)
        : undefined;
    if (target !== undefined) {
      const name =
        target.database === undefined
          ? target.collection
          : `${target.database}.${target.collection}`;
      const rejected = copyRejectedAdvice(
        target,
        {
          mongoError,
          reason,
          document:
            plan.command instanceof RawAggregateCommand
              ? rejectedDocumentOf(error, plan.command, target)
              : { text: '', findable: false },
          unidentified:
            plan.command instanceof RawAggregateCommand
              ? unidentifiedDocumentText(error, plan.command, target, position.source)
              : '',
        },
        laterValidator(target, position.plan.slice(position.operationIndex + 1)),
        position.source,
      );
      return runnerFailure(
        'MIGRATION.EXECUTION_FAILED',
        `Operation ${op.id} failed: the validator of collection ${name} rejected a document ${target.stage === '$merge' ? 'the copy' : 'the $out stage'} wrote`,
        {
          ...rejected,
          meta: {
            operationId: op.id,
            mongoCode,
            ...(typeof codeName === 'string' ? { codeName } : {}),
            collection: name,
          },
        },
      );
    }
    const copy = copyTargetOf(plan);
    if (
      copy !== undefined &&
      (isWriteConcernError(error) || CODES_WITHOUT_OUTCOME.has(mongoCode)) &&
      !isPlannerMergeMove(op.run)
    ) {
      return undefined;
    }
    if (copy !== undefined) {
      const name =
        copy.database === undefined ? copy.collection : `${copy.database}.${copy.collection}`;
      const written =
        copy.stage === '$merge'
          ? `Documents the copy wrote before the error stay in collection ${name}.`
          : `Collection ${name} is as it was: an $out stage replaces it only when the whole pipeline succeeds.`;
      const fix = (runText: string) =>
        mongoErrorFixText('the copy, change its pipeline', position.source, runText);
      return runnerFailure(
        'MIGRATION.EXECUTION_FAILED',
        `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
        {
          why: written,
          advice: {
            withRerun: `${fix('run that migration.ts with node')} ${rerunText('Then run the command again', ranBefore(position, position.operationIndex + 1))}`,
            withoutRerun: fix(RUN_MIGRATION_TS_TEXT),
          },
          meta: {
            operationId: op.id,
            mongoCode,
            ...(typeof codeName === 'string' ? { codeName } : {}),
            collection: name,
          },
        },
      );
    }
    const fixUpdate = (runText: string) =>
      mongoErrorFixText('the update, change it', position.source, runText);
    const ranThisToo = ranBefore(position, position.operationIndex + 1);
    return mongoCode === MONGO_CONVERSION_FAILURE
      ? runnerFailure(
          'MIGRATION.EXECUTION_FAILED',
          `Operation ${op.id} failed: its update met a value MongoDB cannot convert`,
          {
            why: `MongoDB stopped the data transform's update: ${reason}. Documents it updated before that value stay updated.`,
            advice: {
              withRerun: `Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. ${updateRerunText(op, plan)} ${position.source === 'appMigration' ? rerunText("Fix the update in the migration's migration.ts; then run that migration.ts with node; then run the command again", ranThisToo) : `${noMigrationTs(position.source)}${rerunText('Fix the value MongoDB names in the database; then run the command again', ranThisToo)}`}`,
              withoutRerun: `${UPDATED_DOCUMENTS_TEXT} ${updateRerunText(op, plan, 'first')} ${position.source === 'appMigration' ? `Fix the update in the migration's migration.ts; then ${RUN_MIGRATION_TS_TEXT}.` : `${noMigrationTs(position.source)}Fix the value MongoDB names in the database.`}`,
            },
            meta: { operationId: op.id, mongoCode },
          },
        )
      : runnerFailure(
          'MIGRATION.EXECUTION_FAILED',
          `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
          {
            why: 'Documents the update changed before the error stay changed.',
            advice: {
              withRerun: `Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. ${updateRerunText(op, plan)} ${fixUpdate('run that migration.ts with node')} ${rerunText('Then run the command again', ranThisToo)}`,
              withoutRerun: `${UPDATED_DOCUMENTS_TEXT} ${updateRerunText(op, plan, 'first')} ${fixUpdate(RUN_MIGRATION_TS_TEXT)}`,
            },
            meta: {
              operationId: op.id,
              mongoCode,
              ...(typeof codeName === 'string' ? { codeName } : {}),
            },
          },
        );
  }
  if (plan.command instanceof RawDeleteManyCommand) {
    return runnerFailure(
      'MIGRATION.EXECUTION_FAILED',
      `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
      {
        why: 'Documents the delete removed before the error stay removed.',
        advice: {
          withRerun: rerunText(
            'Fix what MongoDB names, then run the command again',
            ranBefore(position),
          ),
        },
        meta: {
          operationId: op.id,
          mongoCode,
          ...(typeof codeName === 'string' ? { codeName } : {}),
        },
      },
    );
  }
  const rewrite = fieldRewriteOf(op);
  if (rewrite === undefined) return undefined;
  const cast = op.meta?.rewrite?.kind === 'cast' ? op.meta.rewrite : undefined;
  if (mongoCode !== MONGO_CONVERSION_FAILURE || cast === undefined) {
    const advice = rewriteErrorAdvice(mongoCode, reason, ranBefore(position));
    return runnerFailure(
      'MIGRATION.EXECUTION_FAILED',
      `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
      {
        why: `Documents the rewrite changed before the error stay changed.${advice === undefined ? '' : ` ${advice.why}`}`,
        advice: advice?.advice,
        meta: {
          operationId: op.id,
          mongoCode,
          ...(typeof codeName === 'string' ? { codeName } : {}),
        },
      },
    );
  }
  const field = fieldStoredAt(position.contract, rewrite.collection, rewrite.field);
  const named =
    field.kind === 'field' ? fieldStatementText(position.contract, field) : rewrite.field;
  return runnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${op.id} failed: a value of field "${named}" in collection ${cast.collection} cannot be cast to ${cast.to}`,
    {
      why: `MongoDB's $convert met a value of field "${named}" it cannot cast to ${cast.to}: ${reason}.`,
      advice: {
        withRerun: `Documents cast before that value stay cast, and a re-run casts the rest. Until it does, a document already cast holds a type the collection's current validator does not allow, so updates to it fail.`,
        withoutRerun: `Documents cast before that value stay cast. ${UPDATED_DOCUMENTS_TEXT}`,
      },
      meta: {
        operationId: op.id,
        mongoCode,
        failedTypeChange: {
          field,
          by: 'cast',
          reason: 'value',
          operationIndex: position.operationIndex,
        },
      },
    },
  );
}

/** The edit that keeps the documents a failed removal found: the removal, replaced by a replacement whose new value is the placeholder `"<stored value>"`. */
function keepRemovedValueEdit(options: RemoveStoredValueOptions): KeepDataEdit {
  const { value, required: _required, enumValue: _enumValue, ...at } = options;
  return {
    remove: callInSentence(new RemoveStoredValueCall(options)),
    replaceWith: callInSentence(
      new ReplaceStoredValueCall({ ...at, from: value, to: '<stored value>' }),
    ),
  };
}

/**
 * Calls `onOperationComplete`. An error it throws is the outcome only when the operation finished:
 * when the operation failed, its own failure, which the user acts on, stays the outcome.
 */
function reportCompleted(
  options: MongoMigrationRunnerExecuteOptions,
  operation: AnyMongoMigrationOperation,
  finished: boolean,
): void {
  try {
    options.callbacks?.onOperationComplete?.(operation);
  } catch (error) {
    if (finished) throw error;
  }
}

/** A count MongoDB returned, when a JavaScript number holds it exactly. */
function exactCount(value: unknown): number | undefined {
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined;
  }
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function isCollation(value: unknown): value is MongoCollation {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'locale') === 'string'
  );
}

/** Plans produced by the contract-space-aware planner carry `spaceId`; a plan without one is the application's. */
function spaceOfPlan(plan: MigrationPlan): string {
  return plan.spaceId ?? APP_SPACE_ID;
}

/** Reads every operation of a space's plan, and throws a refusal that names the operation and its migration. */
export function readPlanOperations({
  plan,
  migrationEdges,
}: Pick<
  MigrationRunnerPerSpaceOptions,
  'plan' | 'migrationEdges'
>): readonly AnyMongoMigrationOperation[] {
  return deserializeMongoOps(
    blindCast<
      readonly unknown[],
      'framework migration plans serialize operations as a readonly JSON entry array'
    >(plan.operations),
    { space: spaceOfPlan(plan), migrations: migrationEdges },
  );
}

/** The default collation `listCollections` reports for the collection `name`. */
function collectionCollationIn(
  collections: readonly Record<string, unknown>[],
  name: string,
): MongoCollation | undefined {
  const options = collections.find((info) => info['name'] === name)?.['options'];
  const collation: unknown =
    typeof options === 'object' && options !== null ? Reflect.get(options, 'collation') : undefined;
  return isCollation(collation) ? collation : undefined;
}

function isTimeSeries(collections: readonly Record<string, unknown>[], name: string): boolean {
  return collections.some((info) => info['name'] === name && info['type'] === 'timeseries');
}

/**
 * Whether the two collections of `copy` have the same collation. The copy's `$unionWith` stage
 * reads the source with the target's collation, and a count of the source with its own, so with
 * different collations the count can select other documents than the copy.
 */
function sameCollation(collections: readonly Record<string, unknown>[], copy: UnionCopy): boolean {
  return collationsMatch(
    collectionCollationIn(collections, copy.into),
    collectionCollationIn(collections, copy.source),
  );
}

export class MongoMigrationRunner {
  constructor(private readonly deps: MongoRunnerDependencies) {}

  async execute(options: MongoMigrationRunnerExecuteOptions): Promise<MongoMigrationRunnerResult> {
    let changedDatabase = false;
    const progress: ApplyProgress = {
      operations: [],
      finished: 0,
      inFlight: false,
      inFlightMayHaveWritten: false,
      recordWriteUnresolved: false,
      signatureWritten: false,
      copyCounts: new Map(),
      sentCopy: undefined,
    };
    const skips = runSkips(options.executionChecks);
    const prismaContractSpace = isPrismaContractSpace(options.plan.spaceId ?? APP_SPACE_ID);
    const copyOfStopped = () => copyUnsafeToRepeatOf(progress, thrownError, skips);
    /**
     * The report on the copies that a new run would repeat. There is none once the signature is
     * written, because the next run then starts after this migration, and none for the Prisma
     * contract space, because its copies skip what an earlier run copied.
     */
    const reportCopies = () =>
      prismaContractSpace || progress.signatureWritten
        ? undefined
        : copyReport(copyOfStopped(), nextRunRepeatsOf(progress, stoppedAtOperation, skips));
    const databaseUnchanged = () =>
      options.databaseChangedBefore !== true &&
      !changedDatabase &&
      !progress.recordWriteUnresolved &&
      !(progress.inFlight && progress.inFlightMayHaveWritten);
    const releaseCandidateAtStart = prismaContractSpace
      ? await this.releaseCandidateCollectionExists()
      : undefined;
    let stoppedAtOperation = false;
    let thrownError: unknown;
    let result: Result<MigrationRunnerPerSpaceSuccessValue, FailureWithAdvice>;
    try {
      result = await this.apply(
        options,
        () => {
          changedDatabase = true;
        },
        progress,
      );
      stoppedAtOperation = progress.finished < progress.operations.length;
    } catch (thrown) {
      if (isInvariantError(thrown)) throw thrown;
      stoppedAtOperation = progress.inFlight;
      thrownError = thrown;
      const { operations, finished } = progress;
      const stopped = operations[stoppedAtOperation ? finished : finished - 1];
      if (stopped === undefined) throw thrown;
      const ofExtension = !prismaContractSpace && spaceOfPlan(options.plan) !== APP_SPACE_ID;
      const error = namingOperation(thrown, stopped, ofExtension);
      const report = reportCopies();
      if (isStructuredError(error)) {
        throw report === undefined
          ? error
          : errorWithCopyReport(error, stopped, report, databaseUnchanged());
      }
      if (prismaContractSpace) {
        const removedDuringRun =
          releaseCandidateAtStart === true &&
          (await this.releaseCandidateCollectionExists()) === false;
        result = notOk(prismaContractSpaceThrownFailure(stopped, error, removedDuringRun));
      } else if (report !== undefined) {
        result = notOk(thrownFailure(stopped, error, stoppedAtOperation, copyOfStopped()?.outcome));
      } else if (stoppedAtOperation && copyTargetOfTransform(stopped) !== undefined) {
        result = notOk(copyNotStartedFailure(stopped, error));
      } else if (
        stoppedAtOperation &&
        isMongoDmlOperation(stopped) &&
        isPlannerMergeMove(stopped.run)
      ) {
        result = notOk(repeatableMoveFailure(stopped, error));
      } else {
        throw error;
      }
    }
    if (result.ok) return ok({ ...result.value, changedDatabase });
    const report = reportCopies();
    return notOk(
      withDatabaseUnchanged(failureWithReportOrAdvice(result.failure, report), databaseUnchanged()),
    );
  }

  /** Applies the plan, calling `wrote` after each command that changes the database, and recording in `progress` how far it got. */
  private async apply(
    options: MongoMigrationRunnerExecuteOptions,
    wrote: () => void,
    progress: ApplyProgress,
  ): Promise<Result<MigrationRunnerPerSpaceSuccessValue, FailureWithAdvice>> {
    const { inspectionExecutor, adapter, driver, executeDdl, prismaCollectionOps } = this.deps;
    const space = spaceOfPlan(options.plan);
    const operations = readPlanOperations(options);
    progress.operations = operations;

    const policyCheck = this.enforcePolicyCompatibility(options.policy, operations);
    if (policyCheck) return policyCheck;

    const existingSignature = await prismaCollectionOps.readSignature(space);
    if (!isPrismaContractSpace(space)) {
      const missing = await prismaCollectionOps.missingPrismaCollections();
      if (missing.length > 0) {
        return notOk(
          prismaCollectionsMissingFailure({
            missing,
            locations: PRISMA_COLLECTIONS_LOCATIONS,
            signatureLocation: prismaCollectionOps.signatureLocation,
          }),
        );
      }
    }

    const signatureCheck = this.ensureSignatureCompatibility(existingSignature, options.plan);
    if (signatureCheck) return signatureCheck;

    const checks = options.executionChecks;
    const runPrechecks = checks?.prechecks !== false;
    const runPostchecks = checks?.postchecks !== false;
    const runIdempotency = checks?.idempotencyChecks !== false;
    const skips = runSkips(checks);
    const ran = (end: number): Ran => ({ operations: operations.slice(0, end), skips });

    const filterEvaluator = new FilterEvaluator();

    let operationsExecuted = 0;

    for (const [operationIndex, operation] of operations.entries()) {
      const counts = await this.copyCountsBefore(operation);
      if (counts !== undefined) progress.copyCounts.set(operationIndex, counts);
      progress.sentCopy = undefined;
      progress.inFlightMayHaveWritten = false;
      options.callbacks?.onOperationStart?.(operation);
      try {
        if (isMongoDmlOperation(operation)) {
          const result = await this.executeDmlOperation(
            operation,
            adapter,
            driver,
            filterEvaluator,
            runIdempotency,
            runPrechecks,
            runPostchecks,
            wrote,
            {
              operationIndex,
              contract: options.destinationContract,
              plan: operations,
              skips,
              prismaContractSpace: isPrismaContractSpace(space),
              source: sourceOf({
                space,
                dirName: migrationDirNameAt(options.migrationEdges, operationIndex),
              }),
            },
            progress,
          );
          if (result.failure) return result.failure;
          if (result.executed) operationsExecuted += 1;
          progress.finished = operationIndex + 1;
          progress.sentCopy = undefined;
          continue;
        }

        if (skips) {
          const allSatisfied = await this.allChecksSatisfied(
            operation.postcheck,
            inspectionExecutor,
            filterEvaluator,
          );
          if (allSatisfied) {
            progress.finished = operationIndex + 1;
            progress.sentCopy = undefined;
            continue;
          }
        }

        if (runPrechecks) {
          const failing = await this.firstFailingCheck(
            operation.precheck,
            inspectionExecutor,
            filterEvaluator,
          );
          if (failing !== undefined) {
            const failedCheck = failedCheckOf(operation.id, 'precheck', failing);
            const migration: MigrationOfOperation = {
              space,
              dirName: migrationDirNameAt(options.migrationEdges, operationIndex),
            };
            return (
              renameTargetExistsRefusal(operation, failing, ran(operationIndex), migration) ??
              createTargetExistsRefusal(operation, failing, ran(operationIndex), migration) ??
              uncheckedCreateRefusal(
                operation,
                failing,
                ran(operationIndex),
                options.policiesInForce,
                migration,
              ) ??
              (await this.documentsFailingValidatorRefusal(
                operation,
                failing,
                options.destinationContract,
                { operationIndex, plan: operations, skips, migration },
              )) ??
              runnerFailure(
                'MIGRATION.PRECHECK_FAILED',
                `Operation ${operation.id} failed during precheck: ${failing.description}`,
                {
                  why: failedPrecheckWhy(failedCheck),
                  meta: { failedCheck },
                },
              )
            );
          }
        }

        for (const [stepIndex, step] of operation.execute.entries()) {
          progress.inFlightMayHaveWritten = stepIndex > 0;
          try {
            await executeDdl(step.command);
          } catch (error) {
            if (!refusedByServer(error)) progress.inFlightMayHaveWritten = true;
            const { command } = step;
            if (!(command instanceof CreateIndexCommand) || !isDuplicateKeyError(error)) {
              throw error;
            }
            const inPlace = await this.collectionInPlace(command.collection);
            return indexBuildFailure(
              operation,
              command,
              error,
              (fields) =>
                backfillStatements(
                  options.destinationContract,
                  command.collection,
                  fields,
                  new Map(),
                  inPlace.rewrite,
                ).map(({ statement }) => `--backfill ${statement}`),
              ran(operationIndex),
            );
          }
          wrote();
        }

        if (runPostchecks) {
          const failing = await this.firstFailingCheck(
            operation.postcheck,
            inspectionExecutor,
            filterEvaluator,
          );
          if (failing !== undefined) {
            const failedCheck = failedCheckOf(operation.id, 'postcheck', failing);
            return runnerFailure(
              'MIGRATION.POSTCHECK_FAILED',
              `Operation ${operation.id} failed during postcheck: ${failing.description}`,
              {
                why: failedPostcheckWhy(failedCheck),
                meta: { operationId: operation.id, failedCheck },
              },
            );
          }
        }

        operationsExecuted += 1;
        progress.finished = operationIndex + 1;
        progress.sentCopy = undefined;
      } catch (error) {
        progress.inFlight = true;
        throw error;
      } finally {
        reportCompleted(options, operation, progress.finished > operationIndex);
      }
    }

    const destination = options.plan.destination;
    const profileHash = options.destinationContract.profileHash ?? destination.storageHash;

    const incomingInvariants = options.plan.providedInvariants ?? [];
    const existingInvariantSet = new Set(existingSignature?.invariants ?? []);
    const incomingIsSubsetOfExisting = incomingInvariants.every((id) =>
      existingInvariantSet.has(id),
    );
    const signatureAlreadyAtDestination =
      existingSignature !== null &&
      existingSignature.storageHash === destination.storageHash &&
      existingSignature.profileHash === profileHash;

    // Skip signature/ledger writes (and schema verification) only when the apply
    // is a true no-op: no operations executed, signature already at destination,
    // and every incoming invariant is already in the stored set.
    //
    // Divergence from the SQL runners (postgres/sqlite): those runners gate
    // the no-op skip on `isSelfEdge` (origin === destination) only, so a
    // non-self-edge `db update` that introspects-as-no-op still writes a
    // ledger entry. Mongo skips even those because the runner has no
    // structural distinction between self-edge and re-apply — invariant-
    // aware routing here does not yet differentiate between the two
    // ledger semantics. If the SQL audit-trail behavior should hold for
    // Mongo too, gate this `isNoOp` on a self-edge check (or, conversely,
    // align the SQL runners to skip non-self-edge no-ops uniformly).
    const isNoOp =
      operationsExecuted === 0 && signatureAlreadyAtDestination && incomingIsSubsetOfExisting;

    if (!isNoOp || options.databasePolicies !== undefined) {
      if (!isPrismaContractSpace(space)) {
        const verified = await this.verifySpaceSchema(options);
        if (verified !== undefined) return verified;
      }

      if (!isNoOp) {
        const destinationSignature: ContractSignatureInsert = {
          storageHash: destination.storageHash,
          profileHash,
          invariants: incomingInvariants,
        };
        progress.recordWriteUnresolved = true;
        if (
          await this.recordLedgerEntries(prismaCollectionOps, space, options, existingSignature)
        ) {
          wrote();
        }
        const swapFailure = existingSignature
          ? await this.updateSignature(
              prismaCollectionOps,
              space,
              existingSignature.storageHash,
              destinationSignature,
            )
          : await this.initSignature(prismaCollectionOps, space, destinationSignature);
        progress.recordWriteUnresolved = false;
        if (swapFailure !== undefined) return notOk(swapFailure);
        progress.signatureWritten = true;
        wrote();
      }

      if (options.databasePolicies !== undefined) {
        progress.recordWriteUnresolved = true;
        const policiesFailure = await this.recordDatabasePolicies(
          prismaCollectionOps,
          options.databasePolicies,
          options.policiesInForce,
        );
        progress.recordWriteUnresolved = false;
        if (policiesFailure !== undefined) return notOk(policiesFailure);
        wrote();
        const signatureMoved = await this.signatureMovedAfterPolicies(
          prismaCollectionOps,
          space,
          destination.storageHash,
        );
        if (signatureMoved !== undefined) return notOk(signatureMoved);
      } else if (!isNoOp && options.policiesInForce !== undefined) {
        const policiesMoved = await this.policiesMovedAfterSignature(
          prismaCollectionOps,
          options.policiesInForce,
        );
        if (policiesMoved !== undefined) return notOk(policiesMoved);
      }
    }

    return ok({ operationsPlanned: operations.length, operationsExecuted });
  }

  /**
   * Checks the space's schema after its operations ran, against the full live database, with the `extra` findings for collections a sibling space owns dropped by the `scopeVerifyResult` the target descriptor's `execute` injects.
   */
  private async verifySpaceSchema(
    options: MongoMigrationRunnerExecuteOptions,
  ): Promise<ResultWithAdvice | undefined> {
    const liveSchema = await this.deps.introspectSchema();
    const rawVerifyResult = verifyMongoSchema({
      contract: options.destinationContract,
      schema: liveSchema,
      strict: options.strictVerification ?? true,
      frameworkComponents: options.frameworkComponents,
      ...(options.context ? { context: options.context } : {}),
    });
    const verifyResult = options.scopeVerifyResult
      ? options.scopeVerifyResult(rawVerifyResult)
      : rawVerifyResult;
    if (verifyResult.ok) return undefined;
    return runnerFailure('MIGRATION.SCHEMA_VERIFY_FAILED', verifyResult.summary, {
      why: schemaCheckWhy(verifyResult.schema.issues),
      meta: { schemaIssues: verifyResult.schema.issues },
    });
  }

  /** Whether the release candidates' collection is gone, as another command bringing the Prisma contract space up to date drops it. A failed listing counts as not gone. */
  /** Whether the release candidates' collection exists, or `undefined` when listing the collections failed. */
  private async releaseCandidateCollectionExists(): Promise<boolean | undefined> {
    try {
      const listed = await this.deps.inspectionExecutor.listCollections(
        new ListCollectionsCommand(),
      );
      return listed.some(({ name }) => name === RELEASE_CANDIDATE_COLLECTION_NAME);
    } catch {
      return undefined;
    }
  }

  /** Writes the signature of a space that has none, unless another process wrote it first. */
  private async initSignature(
    prismaCollectionOps: PrismaCollectionOperations,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    if (await prismaCollectionOps.initSignature(space, destination)) return undefined;
    const found = await prismaCollectionOps.readSignature(space);
    return storageHashMovedFailure(space, null, found, destination);
  }

  /** Writes the signature while it still holds `expectedFrom`. */
  private async updateSignature(
    prismaCollectionOps: PrismaCollectionOperations,
    space: string,
    expectedFrom: string,
    destination: ContractSignatureInsert,
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    if (
      await prismaCollectionOps.updateSignature(space, { storageHash: expectedFrom }, destination)
    ) {
      return undefined;
    }
    const found = await prismaCollectionOps.readSignature(space);
    const failure = signatureSwapFailure(found, expectedFrom);
    if (failure.kind === 'signatureChanged') {
      return signatureChangedFailure(space, expectedFrom, destination);
    }
    return storageHashMovedFailure(space, expectedFrom, found, destination);
  }

  /**
   * After a run writes the database's policies: whether the space's signature still records the contract the run left it at. Another command that moved it between this run's check and its write of the policies could not see them, and would have been refused under them, so the run reports a concurrent change; the records written stand.
   */
  private async signatureMovedAfterPolicies(
    prismaCollectionOps: PrismaCollectionOperations,
    space: string,
    expected: string,
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    const found = await prismaCollectionOps.readSignature(space);
    if (found?.storageHash === expected) return undefined;
    return migrationRunnerFailure(
      'MIGRATION.CONCURRENT_CHANGE',
      "The contract signature was changed by another process while this run recorded the database's policies.",
      {
        why: `This run recorded the database's policies with the signature of space "${space}" at ${expected}, and another process has since moved it to ${found?.storageHash ?? 'nothing'}, under the policies it read before this run changed them. The policies and the signature stand as written. Check the database's state with db verify and migration status before you run anything else.`,
        meta: {
          reason: 'storageHash',
          spaceId: space,
          expectedStorageHash: expected,
          foundStorageHash: found?.storageHash ?? null,
        },
      },
    );
  }

  /**
   * After a run writes a signature under the policies it checked and writes no policies itself: whether the database still records those policies. Another command that changed them between this run's check and its write would have refused this run under them, so the run reports a concurrent change; the signature written stands, since the run's operations have already run.
   */
  private async policiesMovedAfterSignature(
    prismaCollectionOps: PrismaCollectionOperations,
    checkedPolicies: DatabasePolicies,
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    const comparison = compareDatabasePolicies(
      await prismaCollectionOps.readDatabaseConfig(),
      checkedPolicies,
    );
    switch (comparison.kind) {
      case 'held':
        return undefined;
      case 'unreadable':
        throw policiesCorrupt(prismaCollectionOps, comparison.why);
      case 'moved':
        return databasePoliciesMovedFailure(checkedPolicies, comparison.found);
    }
  }

  /**
   * Records the database's policies after the space's signature, and only while they still read as those the run checked, so a change another process made during the run is never overridden. The signature written before stays: the run's operations have already run.
   */
  private async recordDatabasePolicies(
    prismaCollectionOps: PrismaCollectionOperations,
    policies: DatabasePolicies,
    checkedPolicies: DatabasePolicies | undefined,
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    if (await prismaCollectionOps.recordDatabasePolicies(policies, checkedPolicies))
      return undefined;
    if (checkedPolicies === undefined) return undefined;
    const comparison = compareDatabasePolicies(
      await prismaCollectionOps.readDatabaseConfig(),
      checkedPolicies,
    );
    if (comparison.kind === 'unreadable')
      throw policiesCorrupt(prismaCollectionOps, comparison.why);
    return databasePoliciesMovedFailure(
      checkedPolicies,
      comparison.kind === 'moved' ? comparison.found : checkedPolicies,
    );
  }

  /**
   * Writes a ledger entry for each migration of the plan, before the signature, so a signature at the head always has its entries: the Prisma contract space's commands skip the runner once its signature is at the head. The entries go with the storage hash the run started from, which the adapter uses to write each migration once per starting point; see `MongoControlAdapter.writeLedgerEntries`. Returns whether it wrote any.
   */
  private async recordLedgerEntries(
    prismaCollectionOps: PrismaCollectionOperations,
    space: string,
    options: MongoMigrationRunnerExecuteOptions,
    existingSignature: ContractSignatureRecord | null,
  ): Promise<boolean> {
    const plan = options.plan;
    const edges = options.migrationEdges;
    const totalEdgeOps = edges.reduce((sum, edge) => sum + edge.operationCount, 0);
    if (totalEdgeOps !== plan.operations.length) {
      throw new InvariantError(
        `Ledger write: plan.operations length (${plan.operations.length}) does not match sum of migrationEdges operationCount (${totalEdgeOps})`,
      );
    }
    let offset = 0;
    const entries = edges.map((edge) => {
      const edgeOps = plan.operations.slice(offset, offset + edge.operationCount);
      offset += edge.operationCount;
      return {
        from: edge.from,
        to: edge.to,
        migrationName: edge.dirName,
        migrationHash: edge.migrationHash,
        operations: edgeOps,
      };
    });
    if (entries.length === 0) return false;
    await prismaCollectionOps.writeLedgerEntries(
      space,
      existingSignature?.storageHash ?? null,
      entries,
    );
    return true;
  }

  private async executeDmlOperation(
    op: MongoDmlOperation,
    adapter: MongoAdapter,
    driver: MongoQueryable,
    filterEvaluator: FilterEvaluator,
    runIdempotency: boolean,
    runPrechecks: boolean,
    runPostchecks: boolean,
    wrote: () => void,
    position: DmlPosition,
    progress: ApplyProgress,
  ): Promise<{ executed: boolean; failure?: ResultWithAdvice }> {
    if (runPostchecks && runIdempotency && op.postcheck.length > 0) {
      const allSatisfied = await this.evaluateDmlChecks(op.postcheck, filterEvaluator);
      if (allSatisfied) return { executed: false };
    }

    const before = ranBefore(position);
    if (runPrechecks && op.precheck.length > 0) {
      const passed = await this.evaluateDmlChecks(op.precheck, filterEvaluator);
      if (!passed) {
        return {
          executed: false,
          failure:
            renameOverwriteRefusal(op, before) ??
            storedKeyRenameRefusal(op, before) ??
            (await this.documentsHoldingRemovedValueRefusal(op, position)) ??
            runnerFailure(
              'MIGRATION.PRECHECK_FAILED',
              `Operation ${op.id} failed during precheck`,
              {
                meta: { operationId: op.id, name: op.name },
              },
            ),
        };
      }
    }

    for (const plan of op.run) {
      const wireCommand = await adapter.lower(plan, {});
      const copy = copyStartedBy(plan);
      progress.inFlightMayHaveWritten = true;
      if (copy !== undefined) progress.sentCopy = copy;
      try {
        let reportedNoChange = false;
        let reportedChange = false;
        for await (const row of driver.execute<unknown>(wireCommand)) {
          if (reportsNoChangedDocuments(row)) reportedNoChange = true;
          else reportedChange = true;
        }
        if (reportedChange || !reportedNoChange) wrote();
        if (copy !== undefined) progress.sentCopy = { ...copy, confirmedOutcome: 'finished' };
      } catch (error) {
        if (position.prismaContractSpace) throw error;
        const refusal = bypassValidationRefusal(op, plan, error, before);
        if (refusal !== undefined) {
          progress.sentCopy = undefined;
          return { executed: false, failure: refusal };
        }
        const failure = rewriteFailure(op, plan, error, position);
        if (failure === undefined) throw error;
        if (copy !== undefined) {
          progress.sentCopy =
            copy.stage === '$merge' ? { ...copy, confirmedOutcome: 'stoppedPartway' } : undefined;
        }
        wrote();
        return { executed: false, failure };
      }
    }

    if (runPostchecks && op.postcheck.length > 0) {
      const passed = await this.evaluateDmlChecks(op.postcheck, filterEvaluator);
      if (!passed) {
        return {
          executed: false,
          failure:
            (await this.documentsStillMatchingFailure(op, before, position.source)) ??
            runnerFailure(
              'MIGRATION.POSTCHECK_FAILED',
              `Operation ${op.id} failed during postcheck`,
              {
                meta: { operationId: op.id, name: op.name },
              },
            ),
        };
      }
    }

    return { executed: true };
  }

  /**
   * The failure when a stored value removal's precheck finds documents whose required field or key
   * holds the value: how many, one `_id`, the query that finds them all, and how to keep them.
   */
  private async documentsHoldingRemovedValueRefusal(
    op: MongoDmlOperation,
    position: DmlPosition,
  ): Promise<ResultWithAdvice | undefined> {
    const rewrite = op.meta?.rewrite;
    const [check] = op.precheck;
    if (rewrite?.kind !== 'removeStoredValue' || check === undefined) return undefined;
    const { command } = check.source;
    if (!(command instanceof RawAggregateCommand)) return undefined;
    const match: unknown = Reflect.get(command.pipeline[0] ?? {}, '$match');
    if (typeof match !== 'object' || match === null) return undefined;
    const counted = await this.firstRow({
      ...check.source,
      command: new RawAggregateCommand(command.collection, [
        { $match: match },
        { $group: { _id: null, documents: { $sum: 1 }, documentId: { $first: '$_id' } } },
      ]),
    });
    const documents = Number(counted?.['documents'] ?? 0);
    if (documents === 0) return undefined;
    const one = documents === 1;
    const { collection, field, path, value, enumValue, required, filter } = rewrite;
    const place =
      path === undefined
        ? `in field ${field}`
        : `at path ${JSON.stringify(path)} in field ${field}`;
    const query = `db.getCollection(${JSON.stringify(collection)}).find(${mongoshText(match)})`;
    const coordinate =
      enumValue === undefined
        ? undefined
        : {
            ...ifDefined(
              'namespaceId',
              enumValue.namespaceId === undefined
                ? undefined
                : asNamespaceId(enumValue.namespaceId),
            ),
            enum: enumValue.enum,
            member: enumValue.member,
          };
    const named =
      coordinate === undefined
        ? 'the enum value'
        : `enum value "${enumValueStatementText(position.contract, enumValueCoordinateFromJson(coordinate))}"`;
    const keepThem = `${one ? 'It has' : 'One of them has'} _id ${mongoshText(counted?.['documentId'])}. Find them all with ${query} in mongosh. To keep them, add a new member to the enum and rename ${named} to it instead of removing it, or change those documents to another value first.`;
    return runnerFailure(
      'MIGRATION.PRECHECK_FAILED',
      `Operation ${op.id} stopped: ${documents} ${one ? 'document' : 'documents'} in collection ${collection} ${one ? 'holds' : 'hold'} value ${JSON.stringify(value)} ${place}, which is required`,
      {
        why: keepThem,
        advice: {
          withRerun: rerunText(
            'Once the documents are fixed, run the command again',
            ranBefore(position),
          ),
        },
        meta: {
          operationId: op.id,
          name: op.name,
          ...(coordinate === undefined || typeof value === 'boolean'
            ? {}
            : {
                rowsHoldingValue: [
                  {
                    enumValue: coordinate,
                    value,
                    rows: documents,
                    operationIndex: position.operationIndex,
                    keepDataEdit: keepRemovedValueEdit({
                      collection,
                      field,
                      ...ifDefined('path', path),
                      ...ifDefined('filter', filter),
                      value,
                      ...ifDefined('required', required),
                      ...ifDefined('enumValue', enumValue),
                    }),
                  },
                ],
              }),
        },
      },
    );
  }

  /**
   * The failure when a validator change's precheck finds documents the new validator rejects: how
   * many, one `_id`, and the query that finds them all.
   */
  private async documentsFailingValidatorRefusal(
    op: MongoMigrationPlanOperation,
    failed: MongoMigrationCheck,
    contract: MongoContract,
    position: {
      readonly operationIndex: number;
      readonly plan: readonly AnyMongoMigrationOperation[];
      readonly skips: boolean;
      readonly migration: MigrationOfOperation;
    },
  ): Promise<ResultWithAdvice | undefined> {
    const { operationIndex, plan } = position;
    const source = sourceOf(position.migration);
    if (isInspectionCheckSource(failed.source)) return undefined;
    const collMod = validatorSetBy(op);
    if (collMod?.validator === undefined) return undefined;
    const { collection, validator } = collMod;
    const failing = { $nor: [validator] };
    const counted = await this.firstRow({
      ...failed.source,
      command: new RawAggregateCommand(collection, [
        { $match: failing },
        { $group: { _id: null, documents: { $sum: 1 }, documentId: { $first: '$_id' } } },
      ]),
    });
    const documents = Number(counted?.['documents'] ?? 0);
    if (documents === 0) return undefined;
    const documentId = mongoshText(counted?.['documentId']);
    const query = `db.getCollection(${JSON.stringify(collection)}).find(${mongoshText(failing)})`;
    const inPlace = await this.collectionInPlace(collection);
    const validatorBefore = inPlace.validator;
    const touched = fieldsTouched(
      Reflect.get(validatorBefore ?? {}, '$jsonSchema'),
      Reflect.get(validator, '$jsonSchema'),
    );
    const one = documents === 1;
    const documentObjectId = counted?.['documentId'];
    const fields = await this.fieldsOfDocument(
      failed.source,
      collection,
      documentObjectId,
      '$$ROOT',
    );
    const shape =
      fields.size === 0
        ? undefined
        : shapeOfDocument(fields, validatorDocumentShapesOf(Reflect.get(validator, '$jsonSchema')));
    const problems =
      shape === undefined
        ? []
        : await this.documentProblems(
            { source: failed.source, collection, id: documentObjectId },
            fields,
            shape,
            '',
          );
    const nested = nestedFindings(touched, fields);
    const shownProblems = [
      ...problems,
      ...[
        ...nested.lacking.map((key) => `has no ${JSON.stringify(key)}`),
        ...nested.notObjects.map(
          (field) => `holds an element in ${JSON.stringify(field)} that is not an object`,
        ),
      ]
        .filter((text) => !problems.some((problem) => problem.text === text))
        .map((text) => ({ text, uncheckable: false })),
    ];
    const hadValidator = typeof validatorBefore === 'object' && validatorBefore !== null;
    const found = [
      `${touchedSentence(touched, fields)}${one ? 'It has' : 'One of them has'} _id ${documentId}.`,
      ...(shownProblems.length === 0
        ? []
        : [`That document ${joinedList(shownProblems.map(({ text }) => text))}.`]),
      `Find them all with ${query} in mongosh.`,
    ];
    const uncheckable = problems.length > 0 && problems.every((problem) => problem.uncheckable);
    const backfills =
      uncheckable || !hadValidator || source === 'extensionMigration'
        ? { sentences: [], rowsWithoutValue: [] }
        : backfillAdvice(
            contract,
            {
              collection,
              documents: await this.documentsLacking(failed.source, collection, failing, touched),
            },
            touched,
            inPlace.rewrite,
            { operationIndex, renamed: renamedInto(plan, collection) },
          );
    const advice = uncheckable
      ? [
          'A document that holds such a field can never fit the validator, so changing the documents does not help: store the field under a name without "." that does not start with "$".',
        ]
      : hadValidator
        ? [...backfills.sentences, byHandAdvice(collection, source)]
        : [
            source === 'appMigration'
              ? "Change them with a dataTransform in the migration's migration.ts, or with an update in mongosh."
              : 'Change them with an update in mongosh.',
          ];
    const overThem =
      "You can instead apply the validator over them: set checkDocuments to false on this operation in the migration's migration.ts; then";
    const adviceWith = (emit: string) =>
      [
        ...advice,
        ...{
          appMigration: [`${overThem} ${emit}.`],
          extensionMigration: [`${EXTENSION_MIGRATION_TEXT}.`],
          contract: [],
        }[source],
        'This operation did not change the validator.',
      ].join(' ');
    const rerun = rerunText(
      uncheckable
        ? 'Then run the command again'
        : 'Once the documents are fixed, run the command again',
      ranBefore(position),
    );
    return runnerFailure(
      'MIGRATION.PRECHECK_FAILED',
      `Operation ${op.id} stopped: ${documents} ${one ? 'document' : 'documents'} in collection ${collection} ${one ? 'does' : 'do'} not fit the new validator`,
      {
        why: found.join(' '),
        advice: {
          withRerun: `${adviceWith('run that migration.ts with node; then run the command again')} ${rerun}`,
          withoutRerun: adviceWith(RUN_MIGRATION_TS_TEXT),
        },
        meta: {
          operationId: op.id,
          documentsFailingValidator: {
            collection,
            documents,
            documentId,
            query,
            requires: touched.requires,
            retypes: touched.retypes,
          },
          ...(backfills.rowsWithoutValue.length === 0
            ? {}
            : { rowsWithoutValue: backfills.rowsWithoutValue }),
        },
      },
    );
  }

  /**
   * The failure when a rewrite's check still finds documents after its update: how many, one `_id`,
   * and the query that finds them all. Only a data transform's update is the user's to change.
   */
  private async documentsStillMatchingFailure(
    op: MongoDmlOperation,
    before: Ran,
    source: OperationSource,
  ): Promise<ResultWithAdvice | undefined> {
    const what = op.run.some((plan) => copyTargetOf(plan) !== undefined) ? 'copy' : 'update';
    const [check] = op.postcheck;
    const command = check?.source.command;
    if (check?.expect !== 'notExists' || !(command instanceof RawAggregateCommand))
      return undefined;
    const match: unknown = Reflect.get(command.pipeline[0] ?? {}, '$match');
    if (typeof match !== 'object' || match === null) return undefined;
    const counted = await this.firstRow({
      ...check.source,
      command: new RawAggregateCommand(command.collection, [
        { $match: match },
        { $group: { _id: null, documents: { $sum: 1 }, documentId: { $first: '$_id' } } },
      ]),
    });
    const documents = Number(counted?.['documents'] ?? 0);
    if (documents === 0) return undefined;
    const one = documents === 1;
    const documentId = mongoshText(counted?.['documentId']);
    const query = `db.getCollection(${JSON.stringify(command.collection)}).find(${mongoshText(match)})`;
    const found = `${one ? 'It has' : 'One of them has'} _id ${documentId}. Find them all with ${query} in mongosh.`;
    return runnerFailure(
      'MIGRATION.POSTCHECK_FAILED',
      `Operation ${op.id} failed: after its ${what}, ${documents} ${one ? 'document' : 'documents'} in collection ${command.collection} still ${one ? 'matches' : 'match'} its check`,
      {
        why: found,
        advice: {
          withRerun:
            op.operationClass === 'data'
              ? source === 'appMigration'
                ? rerunText(
                    `${what === 'copy' ? "Correct the copy or its check in the migration's migration.ts" : "Change the update in the migration's migration.ts so it changes them too"}; then run that migration.ts with node; then run the command again`,
                    before,
                  )
                : `${noMigrationTs(source)}${rerunText('Change them in mongosh so the check no longer finds them; then run the command again', before)}`
              : `The update this operation runs did not change them: another client may have written them during the apply, or the value it writes does not pass its own check. ${rerunText('Run the command again', before)} If they are still found, change them by hand.`,
          withoutRerun:
            op.operationClass !== 'data'
              ? op.run.some(({ command }) => command instanceof RawDeleteManyCommand)
                ? 'The delete did not remove them: another client may have written them during the apply.'
                : 'The update did not change them: another client may have written them during the apply, or the value it writes does not pass its own check.'
              : source !== 'appMigration'
                ? `The ${what} finished, and its check still finds them. ${EXTENSION_MIGRATION_TEXT}.`
                : `The ${what} finished, and its check still finds them. Either the ${what} or the check in the migration's migration.ts does not do what you intended.`,
        },
        meta: {
          operationId: op.id,
          name: op.name,
          documentsStillMatching: { collection: command.collection, documents, documentId, query },
        },
      },
    );
  }

  /**
   * Why a document does not fit a validator, against `shape`: the required fields it lacks, the
   * fields whose type the validator does not allow, the fields a closed validator does not name, and
   * the same inside each embedded document the validator describes, such as a value object.
   */
  private async documentProblems(
    document: {
      readonly source: MongoQueryPlan;
      readonly collection: string;
      readonly id: unknown;
    },
    fields: ReadonlyMap<string, DocumentField>,
    shape: FieldsShape,
    path: string,
  ): Promise<readonly DocumentProblem[]> {
    const nested = await Promise.all(
      [...fields].map(async ([field, { type }]) => {
        const nestedShape = type === 'object' ? nestedShapeOf(shape.properties[field]) : undefined;
        if (nestedShape === undefined) return [];
        const nestedPath = `${path}${field}`;
        const nestedFields = await this.fieldsOfDocument(
          document.source,
          document.collection,
          document.id,
          `$${nestedPath}`,
        );
        return this.documentProblems(document, nestedFields, nestedShape, `${nestedPath}.`);
      }),
    );
    return [...problemsAgainst(fields, shape, path), ...nested.flat()];
  }

  /**
   * The collection as the database has it now: its validator, and what a rewrite's refusals read of
   * it, whether it is a time-series collection and its validator's `$jsonSchema`.
   */
  private async collectionInPlace(
    collection: string,
  ): Promise<{ readonly validator: unknown; readonly rewrite: RewriteCollection }> {
    const [current] = (
      await this.deps.inspectionExecutor.listCollections(new ListCollectionsCommand())
    ).filter((info) => info['name'] === collection);
    const options: unknown = current?.['options'];
    const readable = typeof options === 'object' && options !== null;
    const validator: unknown = readable ? Reflect.get(options, 'validator') : undefined;
    return {
      validator,
      rewrite: {
        timeSeries: readable && Reflect.get(options, 'timeseries') !== undefined,
        validator: Reflect.get(validator ?? {}, '$jsonSchema'),
      },
    };
  }

  /** Each field or nested key the change makes required that documents matching `failing` lack or hold as `null`, with how many do; a nested key counts only in an object that the document holds. */
  private async documentsLacking(
    source: MongoQueryPlan,
    collection: string,
    failing: Readonly<Record<string, unknown>>,
    touched: TouchedFields,
  ): Promise<ReadonlyMap<string, number>> {
    const lackingFilter = (field: string): Record<string, unknown> | undefined => {
      const key = touched.keys.get(field);
      if (key === undefined) {
        return unrewritableFieldNameReason(field) === undefined ? { [field]: null } : undefined;
      }
      const parsed = storedKeyPath(key.field, key.path);
      return parsed.ok
        ? documentsWithObject(parsed.value, (object) => lacksKey(object, parsed.value.key))
        : undefined;
    };
    const lacking = await Promise.all(
      touched.requires.map(async (field): Promise<readonly (readonly [string, number])[]> => {
        const filter = lackingFilter(field);
        if (filter === undefined) return [];
        const counted = await this.firstRow({
          ...source,
          command: new RawAggregateCommand(collection, [
            { $match: { $and: [failing, filter] } },
            { $count: 'documents' },
          ]),
        });
        const documents = Number(counted?.['documents'] ?? 0);
        return documents === 0 ? [] : [[field, documents]];
      }),
    );
    return new Map(lacking.flat());
  }

  /**
   * Each field of the document with `_id`, at `input`, `$$ROOT` or the path of an embedded document:
   * its BSON type, read with `$type`, and its value.
   */
  private async fieldsOfDocument(
    source: MongoQueryPlan,
    collection: string,
    id: unknown,
    input: string,
  ): Promise<ReadonlyMap<string, DocumentField>> {
    const row = await this.firstRow({
      ...source,
      command: new RawAggregateCommand(collection, [
        { $match: { _id: id } },
        { $limit: 1 },
        {
          $project: {
            _id: 0,
            fields: {
              $map: {
                input: { $objectToArray: input },
                in: ['$$this.k', { $type: '$$this.v' }, '$$this.v'],
              },
            },
          },
        },
      ]),
    });
    const fields: unknown = row?.['fields'];
    return new Map(
      (Array.isArray(fields) ? fields : []).flatMap((entry): [string, DocumentField][] =>
        Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string'
          ? [[entry[0], { type: entry[1], value: entry[2] }]]
          : [],
      ),
    );
  }

  /**
   * The counts for `operation` when it is a copy whose finish they show, read before it starts.
   * They are only advice, so a read that fails leaves them out and the copy runs.
   */
  private async copyCountsBefore(
    operation: AnyMongoMigrationOperation,
  ): Promise<CopyCounts | undefined> {
    if (!isMongoDmlOperation(operation)) return undefined;
    const copy = unionCopyOf(operation);
    const [plan] = operation.run;
    if (copy === undefined || plan === undefined) return undefined;
    try {
      const collections = await this.deps.inspectionExecutor.listCollections(
        new ListCollectionsCommand(),
      );
      if (!sameCollation(collections, copy)) return undefined;
      const counted = await this.copyCounts(plan, copy);
      return counted && { ...counted, targetIsTimeSeries: isTimeSeries(collections, copy.into) };
    } catch (error) {
      if (isInvariantError(error)) throw error;
      return undefined;
    }
  }

  /**
   * The counts that show afterwards whether `copy` finished, read before it runs: first the
   * target's, then the source's for each of its filters. `undefined` when a count or their sum is
   * not a number a JavaScript number holds exactly.
   */
  private async copyCounts(
    plan: MongoQueryPlan,
    copy: UnionCopy,
  ): Promise<Omit<CopyCounts, 'targetIsTimeSeries'> | undefined> {
    const count = async (collection: string, pipeline: readonly Record<string, unknown>[]) => {
      const row = await this.firstRow({
        ...plan,
        collection,
        command: new RawAggregateCommand(collection, [...pipeline, { $count: 'documents' }]),
      });
      return exactCount(row?.['documents'] ?? 0);
    };
    const target = await count(copy.into, []);
    let selected: number | undefined = 0;
    for (const filter of copy.filters.length === 0 ? [undefined] : copy.filters) {
      const one = await count(copy.source, filter === undefined ? [] : [{ $match: filter }]);
      selected = selected === undefined || one === undefined ? undefined : selected + one;
    }
    return target === undefined ||
      selected === undefined ||
      !Number.isSafeInteger(selected) ||
      !Number.isSafeInteger(target + selected)
      ? undefined
      : { target, selected };
  }

  private async firstRow(plan: MongoQueryPlan): Promise<Record<string, unknown> | undefined> {
    const wireCommand = await this.deps.adapter.lower(plan, {});
    for await (const row of this.deps.driver.execute<Record<string, unknown>>(wireCommand)) {
      return row;
    }
    return undefined;
  }

  private async evaluateDmlChecks(
    checks: readonly MongoDmlCheck[],
    filterEvaluator: FilterEvaluator,
  ): Promise<boolean> {
    for (const check of checks) {
      const matchFound = await this.documentsMatch(check, check.source, filterEvaluator);
      const passed = check.expect === 'exists' ? matchFound : !matchFound;
      if (!passed) return false;
    }
    return true;
  }

  private async documentsMatch(
    check: { readonly description: string; readonly filter: MongoFilterExpr },
    source: MongoQueryPlan,
    filterEvaluator: FilterEvaluator,
  ): Promise<boolean> {
    const commandKind = source.command.kind;
    if (!READ_ONLY_CHECK_COMMAND_KINDS.has(commandKind)) {
      throw mongoTargetError(
        'MIGRATION.DATA_TRANSFORM_CHECK_NOT_READ_ONLY',
        `Migration check rejected: command kind "${commandKind}" is not read-only`,
        {
          why: 'A migration check must read with an aggregate or rawAggregate command, so that running it cannot change the database.',
          fix: "Write the check's source as an aggregate or rawAggregate pipeline, not a command that writes.",
          meta: {
            checkDescription: check.description,
            commandKind,
            collection: source.collection,
          },
        },
      );
    }
    const stage = writingStageOf(source.command);
    if (stage !== undefined) {
      throw mongoTargetError(
        'MIGRATION.DATA_TRANSFORM_CHECK_NOT_READ_ONLY',
        `Migration check rejected: stage "${stage}" is not read-only`,
        {
          why: `A migration check must only read, so that running it cannot change the database; the ${stage} stage of its pipeline writes its results to a collection.`,
          fix: `Remove the ${stage} stage from the check's pipeline.`,
          meta: { checkDescription: check.description, stage, collection: source.collection },
        },
      );
    }
    const wireCommand = await this.deps.adapter.lower(source, {});
    for await (const row of this.deps.driver.execute<Record<string, unknown>>(wireCommand)) {
      if (filterEvaluator.evaluate(check.filter, row)) return true;
    }
    return false;
  }

  private async evaluateChecks(
    checks: readonly MongoMigrationCheck[],
    inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
    filterEvaluator: FilterEvaluator,
  ): Promise<boolean> {
    return (
      (await this.firstFailingCheck(checks, inspectionExecutor, filterEvaluator)) === undefined
    );
  }

  private async firstFailingCheck(
    checks: readonly MongoMigrationCheck[],
    inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
    filterEvaluator: FilterEvaluator,
  ): Promise<MongoMigrationCheck | undefined> {
    for (const check of checks) {
      const matchFound = isInspectionCheckSource(check.source)
        ? await this.inspectionMatches(
            check.filter,
            check.source,
            inspectionExecutor,
            filterEvaluator,
          ).catch((error: unknown) => {
            throw isUnsupportedCheck(error) ? rewritten(error, COMPARE_LISTED) : error;
          })
        : await this.documentsMatch(check, check.source, filterEvaluator);
      const passed = check.expect === 'exists' ? matchFound : !matchFound;
      if (!passed) return check;
    }
    return undefined;
  }

  private async inspectionMatches(
    filter: MongoFilterExpr,
    source: AnyMongoInspectionCommand,
    inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
    filterEvaluator: FilterEvaluator,
  ): Promise<boolean> {
    const documents = await source.accept(inspectionExecutor);
    if (source.kind !== 'listIndexes') {
      return documents.some((doc) => filterEvaluator.evaluate(filter, doc));
    }
    let collection: Promise<MongoCollation | undefined> | undefined;
    for (const index of documents) {
      const whenInherited = new IndexFilterEvaluator(index, true).evaluate(filter);
      const whenOwn = new IndexFilterEvaluator(index, false).evaluate(filter);
      // Listing the collections is expensive, so only an index whose match depends on it pays.
      if (whenInherited === whenOwn) {
        if (whenOwn) return true;
        continue;
      }
      collection ??= this.collectionCollation(source.collection, inspectionExecutor);
      const reported = index['collation'];
      const inherits = collationsMatch(
        isCollation(reported) ? reported : undefined,
        await collection,
      );
      if (inherits ? whenInherited : whenOwn) return true;
    }
    return false;
  }

  /** The default collation of the collection, as MongoDB reports it. */
  private async collectionCollation(
    collection: string,
    inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
  ): Promise<MongoCollation | undefined> {
    const collections = await inspectionExecutor.listCollections(new ListCollectionsCommand());
    return collectionCollationIn(collections, collection);
  }

  private async allChecksSatisfied(
    checks: readonly MongoMigrationCheck[],
    inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
    filterEvaluator: FilterEvaluator,
  ): Promise<boolean> {
    if (checks.length === 0) return false;
    return this.evaluateChecks(checks, inspectionExecutor, filterEvaluator);
  }

  private enforcePolicyCompatibility(
    policy: MigrationOperationPolicy,
    operations: readonly AnyMongoMigrationOperation[],
  ): ResultWithAdvice | undefined {
    const allowedClasses = new Set(policy.allowedOperationClasses);
    for (const operation of operations) {
      if (!allowedClasses.has(operation.operationClass)) {
        return runnerFailure(
          'MIGRATION.POLICY_VIOLATION',
          `Operation ${operation.id} has class "${operation.operationClass}" which is not allowed by policy.`,
          {
            why: `Policy only allows: ${[...allowedClasses].join(', ')}.`,
            meta: {
              operationId: operation.id,
              operationClass: operation.operationClass,
            },
          },
        );
      }
    }
    return undefined;
  }

  private ensureSignatureCompatibility(
    signature: ContractSignatureRecord | null,
    plan: MigrationPlan,
  ): ResultWithAdvice | undefined {
    const origin = plan.origin ?? null;
    if (!origin) {
      // No origin assertion on the plan — the caller has done its own
      // correctness check (typically `db update` via live-schema
      // introspection) and does not rely on signature continuity.
      return undefined;
    }

    if (!signature) {
      return runnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        `Missing contract signature: expected origin storage hash ${origin.storageHash}.`,
        { meta: { expectedOriginStorageHash: origin.storageHash } },
      );
    }

    if (signature.storageHash !== origin.storageHash) {
      return runnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        `Existing contract signature (${signature.storageHash}) does not match plan origin (${origin.storageHash}).`,
        {
          meta: {
            signature: { storageHash: signature.storageHash },
            expectedOriginStorageHash: origin.storageHash,
          },
        },
      );
    }

    return undefined;
  }
}
