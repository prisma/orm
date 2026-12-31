import { asNamespaceId } from '@internal/contract/types';
import {
  contractToMongoSchemaIR,
  fieldRewriteOf,
  prismaCollectionsMissingFailure,
} from '@internal/family-mongo/control';
import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import { collationsMatch, verifyMongoSchema } from '@internal/family-mongo/schema-verify';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import {
  APP_SPACE_ID,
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
  indexLookupKey,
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
  AnyMongoDdlCommand,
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
  DropIndexCommand,
  isInspectionCheckSource,
  isMongoDmlOperation,
  ListCollectionsCommand,
  ListIndexesCommand,
  MongoExistsExpr,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type MongoQueryPlan,
  RawAggregateCommand,
  RawDeleteManyCommand,
  RawUpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import type { MongoSchemaIndex } from '@internal/mongo-schema-ir';
import type { MongoCollation } from '@internal/mongo-value';
import { mongoshText } from '@internal/mongo-value/bson-text';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, okVoid, type Result } from '@internal/utils/result';
import {
  isStructuredError,
  type NextAction,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';
import {
  type Advice,
  AFTER_A_LOOK_AT_THE_STOPPED,
  ASK_EXTENSION_AUTHOR,
  adviceOfSteps,
  CORRECTED_MIGRATION_TS,
  choice,
  EXTENSION_MIGRATION_TEXT,
  edit,
  emitContract,
  FLAGS,
  goAroundLink,
  IF_UNCHECKED_MAY_REPEAT,
  type MongoMigrationRunnerErrorCode,
  mongoTargetError,
  type OperationSource,
  planAgain,
  runMigrationTs,
  SIGN_FLAGS,
  stopWrites,
  under,
} from '../mongo-target-errors';
import {
  PRISMA_COLLECTIONS_LOCATIONS,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '../prisma-collections';
import { COMPARE_LISTED, FilterEvaluator } from './filter-evaluator';
import { IndexFilterEvaluator } from './index-filter-evaluator';
import {
  createIndex,
  type RemoveStoredValueOptions,
  rawAggregate,
  unrewritableFieldNameReason,
  unrewritableKeyReason,
} from './migration-factories';
import {
  type ApplyProgress,
  type CopyCounts,
  newApplyProgress,
  noteOperationChange,
  operationsThatMayHaveRun,
} from './mongo-apply-progress';
import {
  concurrentChangeOf,
  type MongoMigrationRunnerFailure,
  policiesCorrupt,
  policiesMovedAfterSignature,
  recordDatabasePolicies,
  recordFoundDone,
  recordMigrations,
  type SpaceApply,
  signatureAfter,
  signatureHolds,
  signatureMovedAfterPolicies,
  signatureMovedSinceRead,
  signatureNotAtPlanStart,
} from './mongo-apply-records';
import { type CopyTarget, copyTargetOf } from './mongo-copy-target';
import { ASIDE_TEXT, dropOfRenamedCollection } from './mongo-dropped-after-rename';
import {
  collationSteps,
  createIndexRightSteps,
  idIndexSteps,
  otherNameSteps,
  repeatedValuesSteps,
  unfinishedIndexSteps,
} from './mongo-index-steps';
import { deserializeMongoOps, serializeMongoOps } from './mongo-ops-serializer';
import {
  outCopyRerunText,
  type UnionCopy,
  unionCopyOf,
  unrecognisedCopyText,
} from './mongo-out-copy-reruns';
import { byHandRenamePlacement, joinedClauses, joinedList, quotedList } from './mongo-plan-text';
import {
  migrationNameOf,
  type PlannedMigration,
  plannedMigrationsOf,
} from './mongo-planned-migrations';
import {
  changedSinceUnsignedStart,
  givesOwnSteps,
  recordedMigrationsText,
  stopAfterUnsignedStart,
  stopBesideOtherCommand,
  unrecordedStop,
} from './mongo-recorded-migrations';
import { type RewriteCollection, rewriteRefusals } from './mongo-rewrite-refusals';
import { storedKeyFieldAt } from './mongo-stored-key-fills';
import {
  callInSentence,
  RemoveStoredValueCall,
  ReplaceStoredValueCall,
  schemaIndexToCreateIndexOptions,
} from './op-factory-call';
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
  /** The database's policies, which the run checked. A refusal offers only the ways they permit, and the run reads the policies again after each signature it writes. */
  readonly policiesInForce?: DatabasePolicies;
}

/** A space's apply: what the framework reports, and whether it changed the database, its signature and ledger included. */
export interface MongoSpaceSuccessValue extends MigrationRunnerPerSpaceSuccessValue {
  readonly changedDatabase: boolean;
}

export type MongoMigrationRunnerResult = Result<
  MongoSpaceSuccessValue,
  MongoMigrationRunnerFailure
>;

/** The same failure, with `advice` at the end of its why. */
function withAdvice(
  failure: MongoMigrationRunnerFailure,
  advice: string | undefined,
): MongoMigrationRunnerFailure {
  if (advice === undefined) return failure;
  const advised = migrationRunnerFailure(failure.code, failure.message, {
    why: withSentence(failure.why, advice),
    meta: failure.meta,
    ...ifDefined('cause', failure.cause),
  });
  if (failure.stack !== undefined) advised.stack = failure.stack;
  return advised;
}

function withSentence(why: string | undefined, sentence: string): string {
  if (why === undefined) return sentence;
  return `${/[.!?]$/.test(why) ? why : `${why}.`} ${sentence}`;
}

/** The same thrown error, with another message, why or advice. */
function rewritten(
  error: StructuredError,
  changes: Partial<Pick<StructuredError, 'message' | 'why' | 'meta'> & Advice>,
): StructuredError {
  const { message, why, fix, nextActions, meta } = { ...error, message: error.message, ...changes };
  const advised = structuredError(error.code, message, {
    ...ifDefined('why', why),
    ...ifDefined('fix', fix),
    ...ifDefined('nextActions', nextActions),
    ...ifDefined('where', error.where),
    ...ifDefined('severity', error.severity),
    ...ifDefined('meta', meta),
    ...ifDefined('docsUrl', error.docsUrl),
    ...ifDefined('cause', error.cause),
  });
  if (error.stack !== undefined) advised.stack = error.stack;
  return advised;
}

/** Whether the database is as it was before the command, records and signature included. */
function databaseIsUnchanged(
  { databaseChangedBefore }: MongoMigrationRunnerExecuteOptions,
  progress: Readonly<ApplyProgress>,
): boolean {
  return (
    databaseChangedBefore !== true &&
    !progress.changedDatabase &&
    !progress.recordWriteUnresolved &&
    !(progress.inFlight && progress.inFlightMayHaveWritten)
  );
}

/** An error of reading the schema while `migration` runs. When the user may not read the state of the indexes of some collection, only this read shows it, and by then the run may have changed the database: then the error says so. What the next run does is left to {@link recordedMigrationsText} when it says that. Any other error as it is. */
function unreadableSchema(
  error: unknown,
  { options, progress }: SpaceRun,
  migration: PlannedMigration,
): unknown {
  if (!isStructuredError(error) || error.code !== 'CONTRACT.INDEX_BUILDS_READ_FAILED') return error;
  const unchanged = databaseIsUnchanged(options, progress);
  const name = migrationNameOf(migration);
  const notRecorded =
    name === undefined
      ? 'The database is not signed with the new contract.'
      : `Migration ${JSON.stringify(name)} is not recorded${progress.recorded.length > 0 ? '' : ', so the next run starts it again'}.`;
  const ran: Ran = {
    operations: progress.operations.slice(migration.start, progress.finished),
    skips: runSkips(options.executionChecks),
    ownSteps: false,
    repeatsStopped: progress.waitMayRepeatSteps,
  };
  // The adapter's error first says how to give the right, and then to run the command again.
  const steps = error.nextActions ?? [];
  const [giveRight, runAgain] = [steps.slice(0, 1), steps.slice(1)];
  return rewritten(error, {
    ...(unchanged
      ? {}
      : {
          why: withSentence(
            error.why,
            `This run has changed the database, and what it changed stays in place. ${notRecorded}`,
          ),
        }),
    ...adviceOfSteps([...giveRight, ...under(rerunCondition(ran), runAgain)]),
    meta: { ...error.meta, databaseUnchanged: unchanged },
  });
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

/**
 * The failure for an error thrown while an operation ran, such as a dropped connection, or right
 * after it finished, so the re-run text reaches the user.
 */
function thrownFailure(
  operation: AnyMongoMigrationOperation,
  error: unknown,
  stoppedOperationFinished: boolean,
  before: Ran,
): MongoMigrationRunnerFailure {
  const reason = error instanceof Error ? error.message : String(error);
  return migrationRunnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    stoppedOperationFinished
      ? `The apply stopped after operation ${operation.id} finished: ${reason}`
      : `Operation ${operation.id} failed: ${reason}`,
    {
      why: rerunText('Fix what the error names, then run the command again', before),
      meta: { operationId: operation.id },
      cause: error,
    },
  );
}

/** What `thrown` says, as a sentence. */
function messageOf(thrown: unknown): string {
  return asSentence(thrown instanceof Error ? thrown.message : String(thrown));
}

function asSentence(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** An error the MongoDB driver or its BSON library threw, for itself or for the server. By name, since a project can hold a second copy of the driver. One of the driver's names has no such prefix: every running command gets it when the driver's monitor of the server times out. */
function isMongoError(error: unknown): error is Error {
  return (
    error instanceof Error && /^((Mongo|BSON)[A-Z]|PoolClearedOnNetworkError$)/.test(error.name)
  );
}

/** A command the server refused: it took no effect, unlike one whose reply was lost or that failed only to reach its write concern. */
function refusedByServer(error: unknown): error is object {
  return (
    typeof error === 'object' && error !== null && Reflect.get(error, 'name') === 'MongoServerError'
  );
}

/**
 * The failure for an error that MongoDB or its driver raised while the `_prisma` space's own migration ran. Each of its steps skips what an earlier run did and copies only what an earlier run did not, so running the command again finishes it; an error another command running the same migration at the same time causes is a concurrent change. A collection not found counts as one only when `_prisma_migrations`, which only that migration drops, existed when the run began and is gone now, so a missing collection for any other reason is reported as it is.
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

/**
 * The failure for an error thrown while a data transform that copies with `$out` or `$merge` ran,
 * when the runner does not recognise the copy: it may have finished, and a re-run copies again
 * unless `skips` and the operation's check shows it ran.
 */
function thrownCopyFailure(
  operation: AnyMongoMigrationOperation,
  error: unknown,
  copy: CopyTarget,
  skips: boolean,
): MongoMigrationRunnerFailure {
  const reason = error instanceof Error ? error.message : String(error);
  const name =
    copy.database === undefined ? copy.collection : `${copy.database}.${copy.collection}`;
  return migrationRunnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${operation.id} failed: ${reason}`,
    {
      why: unrecognisedCopyText(operation.id, { ...copy, name }, skips && hasCheck(operation)),
      meta: { operationId: operation.id },
      cause: error,
    },
  );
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
 * document's `_id`, ending in `$merge` with only its `into` collection.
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
  options?: Partial<Advice> & {
    readonly why?: string;
    readonly meta?: MigrationRunnerFailureMeta;
  },
): MongoMigrationRunnerResult {
  return notOk(migrationRunnerFailure(code, summary, options));
}

/** What a failed before-check says: `why`, the cause and the remedy in one text, for when the CLI gives the steps, and `cause` and `remedy` apart, for when the runner does. `db init` always gives its own steps, so for an extension's migration on a database without a signature it shows `cause` without `remedy`. */
interface Refusal {
  readonly why: string | undefined;
  readonly cause: string;
  readonly remedy: readonly NextAction[];
}

function precheckRefusal(
  summary: string,
  { ownSteps }: Ran,
  { why, cause, remedy }: Refusal,
  meta: MigrationRunnerFailureMeta,
): MongoMigrationRunnerResult {
  return runnerFailure('MIGRATION.PRECHECK_FAILED', summary, {
    ...ifDefined('why', ownSteps ? cause : why),
    ...(ownSteps ? adviceOfSteps(remedy) : {}),
    meta,
  });
}

/** What the next run does with the operations that already ran, as a fact. */
function nextRunText(before: Ran): string {
  return rerunText('The next run starts at the first op of this migration', before);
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
function renameOverwriteRefusal(
  op: MongoDmlOperation,
  before: Ran,
): MongoMigrationRunnerResult | undefined {
  const rewrite = fieldRewriteOf(op);
  if (rewrite === undefined) return undefined;
  const renames: unknown = Reflect.get(rewrite.command.update, '$rename');
  const to: unknown =
    typeof renames === 'object' && renames !== null
      ? Reflect.get(renames, rewrite.field)
      : undefined;
  if (typeof to !== 'string') return undefined;
  const find = precheckFind(op, rewrite.collection);
  const overwrites = `Renaming ${rewrite.field} to ${to} would overwrite their ${to}.`;
  return precheckRefusal(
    `Operation ${op.id} stopped: some documents in collection ${rewrite.collection} already hold ${to} as well as ${rewrite.field}`,
    before,
    {
      why: `${overwrites} Find them with ${find} in mongosh, and move or remove one of the two values in each. ${rerunText('Once the documents are fixed, run the command again', before)}`,
      cause: `${overwrites} The query ${find} in mongosh finds them. ${nextRunText(before)}`,
      remedy: [
        choice(
          `Find the documents that hold both ${rewrite.field} and ${to} with ${find} in mongosh, move or remove one of the two values in each, and run the command again`,
        ),
      ],
    },
    { operationId: op.id, name: op.name },
  );
}

/**
 * The failure when a key rename's before-check finds objects that already hold the new key, which
 * the rename would overwrite: how to find them, and that the plan resumes.
 */
function storedKeyRenameRefusal(
  op: MongoDmlOperation,
  before: Ran,
): MongoMigrationRunnerResult | undefined {
  const rewrite = op.meta?.rewrite;
  if (rewrite?.kind !== 'renameStoredKey') return undefined;
  const keyPath = storedKeyPath(rewrite.field, rewrite.path);
  if (!keyPath.ok) return undefined;
  const from = JSON.stringify(keyPath.value.key);
  const to = JSON.stringify(rewrite.to);
  const overwrites = `Renaming key ${from} to ${to} would overwrite their ${to}.`;
  const find = precheckFind(op, rewrite.collection);
  return precheckRefusal(
    `Operation ${op.id} stopped: some objects at path ${JSON.stringify(keyPath.value.objectsText)} in field ${rewrite.field} of collection ${rewrite.collection} already hold key ${to} as well as key ${from}`,
    before,
    {
      why: `${overwrites} Find them with ${find} in mongosh, and remove one of the two keys from each of those objects. ${rerunText('Once the documents are fixed, run the command again', before)}`,
      cause: `${overwrites} The query ${find} in mongosh finds them. ${nextRunText(before)}`,
      remedy: [
        choice(
          `Find the objects that hold both key ${from} and key ${to} with ${find} in mongosh, remove one of the two keys from each, and run the command again`,
        ),
      ],
    },
    { operationId: op.id, name: op.name },
  );
}

/** A data transform with a check runs again, too, when a later op has made the check find something to change. */
const STILL_DONE = 'still finds nothing left to do after the later ops';

/** What has to happen before `from` gets another name when a data transform that ran before the rename may read it. */
function checkBeforeRenameSteps(
  from: string,
  kind: 'appMigration' | 'extensionMigration',
): readonly NextAction[] {
  const look = 'First look at the data transforms that this migration ran before the rename';
  return kind === 'appMigration'
    ? [
        edit(
          `${look}. If one reads ${from}, it must not run again once ${from} is missing. If it has no check that ${STILL_DONE}, and no database has finished the migration, give it one in migration.ts before you rename ${from}`,
        ),
        runMigrationTs(
          `After you gave the data transform that reads ${from} a check that ${STILL_DONE}`,
        ),
        choice(
          `If such a data transform reads ${from}, has no check that ${STILL_DONE}, and a database has finished the migration, don't rename ${from}, and go around the migration`,
        ),
        goAroundLink(
          `a data transform that ran before the rename reads ${from}, has no check that ${STILL_DONE}, and a database has finished the migration`,
        ),
      ]
    : [
        choice(
          `${look}. If one reads ${from}, and has no check that ${STILL_DONE}, don't rename ${from}: only a new version of the extension can give it such a check`,
        ),
      ];
}

/**
 * The failure when a collection rename's before-check finds that the new collection already exists.
 */
function renameTargetExistsRefusal(
  op: MongoMigrationPlanOperation,
  failed: MongoMigrationCheck,
  before: Ran,
  migration: MigrationOfOperation,
): MongoMigrationRunnerResult | undefined {
  const rename = op.execute.find(
    (step) => step.command instanceof RenameCollectionCommand,
  )?.command;
  if (!(rename instanceof RenameCollectionCommand) || failed.expect !== 'notExists') {
    return undefined;
  }
  const { collection: from, to } = rename;
  const kind = sourceOf(migration);
  const transformsRan = before.operations.some(isMongoDmlOperation);
  const why = [
    `The database has both ${from} and ${to}, and this migration gives ${from} the name ${to}, which has to be free for that.`,
    `After an earlier run that stopped, ${to} may hold the documents that were in ${from}.`,
    nextRunText(before),
    ...(transformsRan && kind !== 'contract'
      ? [
          `A data transform has run before the rename. If it reads ${from}, as a copy with $out does, it would empty what it filled once ${from} is missing, unless it has a check that ${STILL_DONE}.`,
        ]
      : []),
    ASIDE_TEXT,
  ].join(' ');
  const stopped = stopWrites(`${from} and ${to}`, 'the run has finished and the two are compared');
  const safeToRename = transformsRan
    ? `no data transform that ran before the rename reads ${from} without a check that ${STILL_DONE}`
    : undefined;
  /** The start of a step, with `more` that has to be true. */
  const onlyOnce = (more: string) =>
    `Only once ${safeToRename === undefined ? '' : `${safeToRename}, and `}${more}`;
  const temporary = `If ${to} is a temporary name that a refused rename suggested`;
  const emitted = emitContract('After you gave the collection another temporary name');
  const steps: readonly NextAction[] =
    kind === 'contract'
      ? [
          choice(
            `First ${stopWrites(to, 'its documents are imported again')}. Then look at ${to}, and export what you need of it with mongodump`,
          ),
          choice(
            `Only once the application's writes to ${to} are stopped, and you have exported what you need of it, drop it, and run the command again`,
          ),
          choice(
            `Once the command has finished, import the documents you exported from ${to} into the new ${to}`,
          ),
          edit(`${temporary}, you can instead ${newTemporaryName(to)}`),
          emitted,
          choice(
            'Once the contract with the other temporary name is emitted, run the command again',
          ),
        ]
      : [
          ...(transformsRan ? checkBeforeRenameSteps(from, kind) : []),
          choice(
            `${safeToRename === undefined ? 'First' : `Only once ${safeToRename}:`} ${stopped}. Then look at ${to}. If it holds the documents that were in ${from}, copy what you need of ${from} into it`,
          ),
          choice(
            `${onlyOnce(`the application's writes to ${from} and ${to} are stopped`)}: if ${to} holds the documents that were in ${from}, and what you need of ${from} is copied into it, rename ${from} to an unused name. If ${to} does not hold them, rename ${to} to an unused name. Don't run db update before you have what you need of the renamed collection, because it drops a collection that no contract has`,
          ),
          choice(
            `${onlyOnce(`${from} or ${to} has an unused name and the writes are still stopped`)}: run the command again`,
          ),
          ...(kind === 'appMigration'
            ? [
                edit(
                  `If an earlier op of this migration created ${to}, as a createIndex on ${to} does, ${to} holds no documents, and no database has finished the migration, change its migration.ts: ${byHandRenamePlacement(from, to)}`,
                ),
                runMigrationTs('After you moved the rename in migration.ts'),
                choice(
                  `Once the file with the moved rename has run, drop ${to} only if it holds no documents, and run the command again`,
                ),
                edit(
                  `${temporary}, the contract source still has it, and no database has finished this migration or a later one, you can instead ${newTemporaryName(to)}, ${AFTER_A_LOOK_AT_THE_STOPPED}`,
                ),
                emitted,
                planAgain(
                  'Once the contract with the other temporary name is emitted, and if no database has finished this migration or a later one, plan a new migration in its place',
                ),
              ]
            : []),
        ];
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${op.id} stopped: collection ${to} already exists, so collection ${from} cannot be renamed to it`,
    { why, ...adviceOfSteps(steps), meta: { operationId: op.id } },
  );
}

/** The name of the index on `_id` that MongoDB gives every collection. */
const ID_INDEX_NAME = '_id_';

/** What a refusal of an index the collection already has needs to know, beside the operation. */
interface ExistingIndex {
  readonly source: OperationSource;
  readonly before: Ran;
  /** Whether the contract the run leads to has an index of the name the database holds it under, or, for the index on only `_id`, that index under any name. */
  readonly inContract: boolean;
  /** Whether the contract's index of that name has the keys and options of the index the database holds. */
  readonly asInContract: boolean;
  /** Whether only the name in the `createIndex` call is wrong: with the contract's name for the index, its check would hold, and no later operation of the run creates the index under that name. */
  readonly wrongName: boolean;
  /** Whether a later operation of the run drops the index the database holds. */
  readonly droppedLater: boolean;
}

/** The failure when a createIndex creates the index on only `_id`, which MongoDB makes itself. */
function idIndexRefusal(
  op: MongoMigrationPlanOperation,
  create: CreateIndexCommand,
  { source, before, inContract }: ExistingIndex,
): MongoMigrationRunnerResult {
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Op ${op.id} stopped: collection ${create.collection} already has this index, under the name ${ID_INDEX_NAME}`,
    {
      ...ifDefined(
        'why',
        joinedSentences([
          'MongoDB creates the index on _id itself, always under this name, and does not let anyone drop it.',
          source === 'extensionMigration'
            ? `${EXTENSION_MIGRATION_TEXT}.`
            : inContract || source === 'contract'
              ? 'The contract asks for a second one, which cannot exist.'
              : "The contract does not have this index, so only the createIndex call in this migration's migration.ts asks for it.",
          repeatedOperationsText(before),
        ]),
      ),
      meta: { operationId: op.id, collection: create.collection, index: ID_INDEX_NAME },
      ...idIndexSteps(source, inContract, rerunCondition(before)),
    },
  );
}

/** What the operations after the one that stopped do to `collection`: the name it has after them, and whether one creates or drops an index named `index` on it. */
function laterOnCollection(
  { operations, finished }: Readonly<ApplyProgress>,
  collection: string,
  index: string,
): {
  readonly collection: string;
  readonly createsIndex: boolean;
  readonly dropsIndex: boolean;
} {
  let name = collection;
  let createsIndex = false;
  let dropsIndex = false;
  for (const operation of operations.slice(finished + 1)) {
    if (isMongoDmlOperation(operation)) continue;
    for (const { command } of operation.execute) {
      if (command.collection !== name) continue;
      if (command instanceof RenameCollectionCommand) name = command.to;
      if (command instanceof CreateIndexCommand && indexNameOf(command) === index) {
        createsIndex = true;
      }
      if (command instanceof DropIndexCommand && command.name === index) dropsIndex = true;
    }
  }
  return { collection: name, createsIndex, dropsIndex };
}

/** The checks that hold when the database has this index, read back from their stored form as a run reads those of `ops.json`: the factory writes a BSON value of the filter as Extended JSON, and the database returns the value. */
function indexChecks(
  ...index: Parameters<typeof createIndex>
): AnyMongoMigrationOperation['postcheck'] {
  const stored: unknown[] = JSON.parse(serializeMongoOps([createIndex(...index)]));
  return deserializeMongoOps(stored).flatMap(({ postcheck }) => [...postcheck]);
}

/** Whether the contract has an index named `found`. */
function nameInContractText(found: string, inContract: boolean): string {
  return inContract
    ? `The contract has an index named ${found} on this collection too.`
    : `The contract has no index named ${found} on this collection.`;
}

/** What an index that exists under another name means for the run. It gives no way out, because `db init` prints it without the steps, and there the contract changes and the index stays. */
function otherNameText(
  create: CreateIndexCommand,
  found: string,
  { source, inContract, wrongName, droppedLater }: ExistingIndex,
): string | undefined {
  const extension = source === 'extensionMigration' ? `${EXTENSION_MIGRATION_TEXT}.` : undefined;
  if (wrongName && source !== 'contract') {
    return joinedSentences([
      `The contract names this index ${found}, and nothing later in this run creates it under that name, so the createIndex call of this migration has the wrong name.`,
      droppedLater ? `A later dropIndex call of this run would drop ${found}.` : undefined,
      extension,
    ]);
  }
  return joinedSentences([
    `So ${indexNameOf(create)} cannot exist beside ${found}.`,
    nameInContractText(found, inContract),
    extension,
  ]);
}

/** The failure when a createIndex's before-check finds the same index under another name. */
function indexUnderOtherNameRefusal(
  op: MongoMigrationPlanOperation,
  create: CreateIndexCommand,
  found: string,
  existing: ExistingIndex,
): MongoMigrationRunnerResult {
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Op ${op.id} stopped: collection ${create.collection} already has this index, under the name ${found}`,
    {
      ...ifDefined(
        'why',
        joinedSentences([
          'MongoDB cannot hold two indexes with the same keys and options, and cannot rename one.',
          otherNameText(create, found, existing),
          repeatedOperationsText(existing.before),
        ]),
      ),
      meta: { operationId: op.id, collection: create.collection, index: found },
      ...otherNameSteps({
        ...existing,
        found,
        creates: indexNameOf(create),
        unique: create.unique === true,
        rerunOnlyIf: rerunCondition(existing.before),
      }),
    },
  );
}

/** What MongoDB fills in for a collation field that is not written, in most locales: some have another `caseFirst`, `alternate`, `normalization` or `backwards`. */
const USUAL_COLLATION: Omit<Required<MongoCollation>, 'locale'> = {
  caseLevel: false,
  caseFirst: 'off',
  strength: 3,
  numericOrdering: false,
  alternate: 'non-ignorable',
  maxVariable: 'punct',
  normalization: false,
  backwards: false,
};

interface UnwrittenCollationField {
  readonly field: string;
  readonly found: unknown;
  readonly usual: unknown;
}

/** The fields that `written` leaves out and in which the collation MongoDB reports differs from what it usually fills in: a check does not compare them, so the two may be different indexes. */
function unwrittenCollationDifferences(
  written: MongoCollation | undefined,
  reported: unknown,
): readonly UnwrittenCollationField[] {
  if (written === undefined || !isCollation(reported)) return [];
  return Object.entries(USUAL_COLLATION).flatMap(([field, usual]) => {
    const found: unknown = Reflect.get(reported, field);
    return Object.hasOwn(written, field) || found === undefined || found === usual
      ? []
      : [{ field, found, usual }];
  });
}

/** The failure when a createIndex's before-check finds an index whose collation differs only in fields the call does not write, which MongoDB can hold beside the new one. */
function unwrittenCollationRefusal(
  op: MongoMigrationPlanOperation,
  create: CreateIndexCommand,
  found: string,
  unwritten: readonly UnwrittenCollationField[],
  existing: ExistingIndex,
): MongoMigrationRunnerResult {
  const name = indexNameOf(create);
  const fieldsAs = (value: 'found' | 'usual') =>
    unwritten.map((entry) => `${entry.field}: ${JSON.stringify(entry[value])}`).join(', ');
  return runnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Op ${op.id} stopped: index ${found} of collection ${create.collection} has the same keys, and a collation that index ${name} does not say it differs from`,
    {
      ...ifDefined(
        'why',
        joinedSentences([
          `The check compares only the collation fields that are written. Index ${found} has ${fieldsAs('found')}, which the collation of ${name} leaves out. MongoDB fills in a value of its own there, usually ${fieldsAs('usual')}, and can then hold both indexes.`,
          `The two can exist together only if the collation of ${name} differs from that of ${found}, and the check sees only a difference that is written.`,
          existing.asInContract
            ? `The contract has ${found} too, and nothing would create it again after a drop.`
            : nameInContractText(found, existing.inContract),
          existing.source === 'extensionMigration' ? `${EXTENSION_MIGRATION_TEXT}.` : undefined,
          repeatedOperationsText(existing.before),
        ]),
      ),
      meta: { operationId: op.id, collection: create.collection, index: found },
      ...collationSteps({
        ...existing,
        found,
        creates: name,
        fields: fieldsAs('usual'),
        unique: create.unique === true,
        rerunOnlyIf: rerunCondition(existing.before),
      }),
    },
  );
}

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

/** The options that `create` sets, as MongoDB names them. */
function optionsSetBy(create: CreateCollectionCommand): object {
  const { kind: _kind, collection: _collection, ...options } = create;
  return options;
}

function withOptions(options: object): string {
  return Object.keys(options).length === 0
    ? 'without options'
    : `with the options ${mongoshText(options)}`;
}

/**
 * The failure when a create's before-check finds a collection of that name. With skips on, the
 * create's after-check did not take it as the one it makes: made another way, with other options.
 * With skips off, the runner did not compare its options, so it may be the one an earlier run made.
 */
async function createTargetExistsRefusal(
  op: MongoMigrationPlanOperation,
  failed: MongoMigrationCheck,
  before: Ran,
  migration: MigrationOfOperation,
  optionsInPlace: (collection: string) => Promise<object>,
): Promise<MongoMigrationRunnerResult | undefined> {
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
  const dropStep = choice(`If ${name} holds nothing you need, drop it, and run the command again`);
  const holdsNeeded = `If ${name} holds documents you need, give it ${options}`;
  const both = `The database has collection ${name} ${withOptions(await optionsInPlace(name))}, and ${creator} creates it ${withOptions(optionsSetBy(create))}.`;
  if (!before.skips) {
    const notCompared = `Postchecks or idempotency checks are turned off, so the runner did not compare the options of collection ${name} with ${options}.`;
    return precheckRefusal(
      `Operation ${op.id} stopped: collection ${name} already exists`,
      before,
      {
        why: `${notCompared} ${drop} Otherwise give collection ${name} those options if it lacks them; then run the command again with postchecks and idempotency checks on, which skip the creation once collection ${name} has them.`,
        cause: `${notCompared} ${both} ${nextRunText(before)}`,
        remedy: [
          dropStep,
          choice(
            `${holdsNeeded}, if it lacks them, and run the command again with postchecks and idempotency checks on, which skip the creation then`,
          ),
        ],
      },
      { operationId: op.id },
    );
  }
  return precheckRefusal(
    `Operation ${op.id} stopped: collection ${name} already exists without the options ${creator} creates it with`,
    before,
    {
      why: `${drop} Otherwise give collection ${name} ${options}; then run the command again, which skips the creation.`,
      cause: `${both} ${nextRunText(before)}`,
      remedy: [
        dropStep,
        choice(`${holdsNeeded}, and run the command again, which then skips the creation`),
      ],
    },
    { operationId: op.id },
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
function droppedText(name: string, before: Ran): string {
  return `Drop ${name} only if it holds nothing you need, even when an earlier run of this command created it: an operation of that run may have moved documents into it from a collection it then deleted them from, and those documents are only in ${name}. ${rerunText('After you drop it, run the command that stopped again, as you ran it', before)}`;
}

const NEXT_STOP_TEXT =
  ' The next run may stop at another create in the same state, in this migration or in another migration it applies; the same steps apply to it.';

/** The space of the migration an operation belongs to, and its directory name when the run knows it. */
interface MigrationOfOperation {
  readonly space: string;
  readonly dirName: string | undefined;
}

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

const SIGNED_BY_HAND_FACTS =
  'db sign checks the collections, their validators and their indexes against the contract a migration leads to, not the documents. The next run then starts after that migration, and migration status does not mark it "applied", since no run of it is recorded.';

/**
 * The way past a create with no after-check that leaves the migration as it is: apply what did not
 * run by hand, then sign. `db sign` needs `reconcile`, so the way is left out on a database whose
 * policies permit only migrations (ADR 320), and `offered` is false for a run that began without a
 * signature and has changed the database, where `db sign` is not offered at all (ADR 038).
 */
function signedByHandText(policies: DatabasePolicies | undefined, offered: boolean): string {
  if (!offered || (policies !== undefined && !policies.change.includes('reconcile'))) return '';
  return ` Or, without moving the documents, leave the migration as it is: apply by hand the operations of this migration that did not run; then run db sign with the name of this migration's directory, ${SIGN_FLAGS}. db sign checks the collections, their validators and their indexes against the contract this migration leads to, not the documents, so first check yourself that the documents are as the operations you applied leave them. It then records the database at that contract, so the next run starts after this migration. migration status then shows the database as up to date, but does not mark this migration as applied, since no run of it is recorded.`;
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
  signingOffered: boolean,
  migration: MigrationOfOperation,
): MongoMigrationRunnerResult {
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
      ? `If no other database has finished this migration, run its migration.ts with node, which writes its ops.json again with the after-check and changes the migration's hash, then run the command again${before.skips ? `: ${skipped}.` : ` with postchecks and idempotency checks on, since only they skip it: ${skipped}.`}`
      : 'This migration belongs to an extension, so only a new version of the extension can write its ops.json again.';
  const cannotTell = `This migration's ops.json was written before a creation had an after-check, so the runner cannot tell whether an earlier run of this migration made collection ${name}.`;
  const aside = movedAsideText(name, { space: migration.space, dirName });
  const signed = source === 'appMigration' && signedByHandText(policies, signingOffered) !== '';
  return precheckRefusal(
    `Operation ${op.id} stopped: collection ${name} already exists, and this migration's create has no after-check that lets a run skip it`,
    before,
    {
      why: `${cannotTell} ${emittedAgain} ${droppedText(name, before)} ${aside}${source === 'appMigration' ? signedByHandText(policies, signingOffered) : ''}${NEXT_STOP_TEXT}`,
      cause: [
        cannotTell,
        ...(source === 'appMigration' ? [] : [emittedAgain]),
        nextRunText(before),
        `An op of an earlier run may have moved documents into ${name} from a collection it then deleted them from, and those documents are only in ${name}.`,
        ...(signed ? [SIGNED_BY_HAND_FACTS] : []),
        NEXT_STOP_TEXT.trim(),
      ].join(' '),
      remedy: [
        ...(source === 'appMigration'
          ? [
              {
                ...runMigrationTs(''),
                label:
                  "If no other database has finished this migration, run its migration.ts as it is, which writes ops.json again with the after-check and changes the migration's hash",
              },
              choice(
                `Once ops.json has the after-check, run the command again${before.skips ? '' : ' with postchecks and idempotency checks on, since only they skip the creation'}: ${skipped}`,
              ),
            ]
          : []),
        choice(
          `Drop ${name} only if it holds nothing you need, even when an earlier run of this command created it, and run the command that stopped again, as you ran it`,
        ),
        choice(
          `If ${name} holds documents you need, stop the application's writes to it until every step is done, and move it aside: take every step of the error reference, so that the documents stay until the copy back is checked. ${source === 'appMigration' ? `Where it runs db migrate, give it --to ${dirName}, ${FLAGS}` : 'Where it runs db migrate, run this command again as you ran it'}`,
        ),
        {
          kind: 'open-url',
          label: `If ${name} holds documents you need, follow "Moving a MongoDB collection aside"${source === 'appMigration' ? '' : ", with its part for an extension's migration"}`,
          url: 'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.PRECHECK_FAILED',
        },
        ...(signed
          ? [
              choice(
                `Leave the migration as it is, without moving the documents: do by hand what it still has to do, which is to give ${name} ${createOptionsText(create, source)}, and then each op after this creation that has not run yet: an earlier run may have finished some of them. Check that the documents are as those ops leave them, and only then run db sign ${dirName}, ${SIGN_FLAGS}`,
              ),
            ]
          : []),
      ],
    },
    { operationId: op.id },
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
  signingOffered: boolean,
  migration: MigrationOfOperation,
): MongoMigrationRunnerResult | undefined {
  const create = uncheckedCreateOf(op);
  if (create === undefined || failed.expect !== 'notExists') return undefined;
  return uncheckedCreateTargetExistsRefusal(
    op,
    create,
    before,
    policies,
    signingOffered,
    migration,
  );
}

/**
 * What a re-run of a data transform's update that stopped part way does with the documents it
 * already changed. An update whose filter is the `$match` of its check, as the transforms the
 * planner writes for `--convert` and `--backfill` are, runs again only over the documents that
 * filter still selects. Whether a changed document left the filter depends on the update, which the
 * user writes, so the text says what happens either way.
 */
function updateRerunText(op: MongoDmlOperation, plan: MongoQueryPlan): string {
  return runFilterIsCheckFilter(op, plan)
    ? 'When the command runs again, this update changes only the documents its filter still selects, the same documents its check finds. A document it already took out of that filter is not changed again. A document it changed but left inside that filter, as an update of only other fields does, is changed again.'
    : 'When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents before you run the command again.';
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
  /** See {@link givesOwnSteps}. */
  readonly ownSteps: boolean;
  /** Whether the operation that stopped had run a step that the next run repeats. */
  readonly repeatsStopped?: boolean;
}

/** `before`, and whether one of `ran`, the steps the operation that stopped has run, is more than a `createIndex`, which changes nothing the second time. The next run repeats them all, because the operation is not done until its index is finished. */
function withStepsOfStopped(
  before: Ran,
  ran: readonly { readonly command: AnyMongoDdlCommand }[],
): Ran {
  return {
    ...before,
    repeatsStopped: ran.some(({ command }) => !(command instanceof CreateIndexCommand)),
  };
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
    ? `${runAgain}. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again.`
    : `${runAgain}; operations that already ran are skipped.`;
}

/** Which operations that ran before the one that stopped the next run repeats, or `undefined` when it skips them all. */
function repeatedOperationsText(before: Ran, nextRun = 'The next run'): string | undefined {
  return joinedSentences([
    repeatedEarlierText(before),
    before.repeatsStopped
      ? `${nextRun} repeats the steps that the op that stopped had already run.`
      : undefined,
  ]);
}

function repeatedEarlierText({ operations, skips }: Ran): string | undefined {
  if (operations.length === 0) return undefined;
  if (!skips) {
    return 'With postchecks or idempotency checks turned off, the next run repeats each op that already ran.';
  }
  return operations.some((operation) => operation.postcheck.length === 0)
    ? 'The next run skips an op whose check shows it already ran, and repeats one with no check, such as a copy in a dataTransform.'
    : undefined;
}

/** The condition under which the command may run again after a stop, or `undefined` when the next run skips every operation that already ran. */
function rerunCondition({ operations, skips, repeatsStopped }: Ran): string | undefined {
  const unchecked = operations.some((operation) => operation.postcheck.length === 0);
  if (!repeatsStopped) {
    if (operations.length > 0 && !skips) {
      return 'Only if the ops that this migration has already run can run again without harm';
    }
    return unchecked ? IF_UNCHECKED_MAY_REPEAT : undefined;
  }
  const stopped = 'the steps that the op that stopped had already run';
  if (operations.length > 0 && !skips) {
    return `Only if the ops that this migration has already run, and ${stopped}, can run again without harm`;
  }
  return unchecked
    ? `Only if the ops without a check that this migration has already run, such as a dropCollection, and ${stopped}, can run again without harm`
    : `Only if ${stopped} can run again without harm`;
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
  /** The field that the validator cannot check, by its path. */
  readonly field?: string;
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
      : [
          {
            text: `has ${named(field)}, which the new validator cannot check: ${reason}`,
            field: `${path}${field}`,
          },
        ];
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
    ...unchecked.map((problem) => ({ ...problem, uncheckable: true })),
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
  /** The same as `sentences`, for when the runner gives the steps. */
  readonly steps: readonly NextAction[];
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
  if (accepted.length === 0) return { sentences: [], steps: [], rowsWithoutValue: [] };
  const statements = [...new Set(accepted.map(({ statement }) => `--backfill ${statement}`))];
  const subjects = new Map(
    accepted.map(({ stored, subject }) => [
      migrationSubjectKey(subject),
      { subject, documents: lacking.documents.get(stored) ?? 0 },
    ]),
  );
  const fields = quotedList(accepted.map(({ stored }) => stored));
  const newVariants = newVariantFieldsAdvice(
    contract,
    lacking.collection,
    lackingFields.flatMap((field) => {
      const discriminator = touched.ofNewVariants.get(field);
      return discriminator === undefined ? [] : [{ field, discriminator }];
    }),
    accepted,
  );
  return {
    sentences: [
      `To give ${fields} values you choose, plan the change with ${statements.join(' ')}, as the steps to take describe.`,
      ...newVariants,
    ],
    steps: [
      planAgain(
        `If no database has finished this migration or a later one, you can instead give ${fields} values you choose: plan a new migration in its place with migration plan, from the contract at which the stopped one starts, with ${statements.join(' ')}, with the --config of this command if it had one`,
        newVariants,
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
    const inModel = contract.domain.namespaces[field.namespaceId]?.models[field.model];
    if (inModel?.fields[field.field]?.nullable === true) return [];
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
  return `The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them ${ways} with an update command that sets bypassDocumentValidation: true, such as ${bypassingUpdate(collection)}.`;
}

function bypassingUpdate(collection: string): string {
  return `db.runCommand({ update: ${JSON.stringify(collection)}, updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true })`;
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
): MongoMigrationRunnerResult | undefined {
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
      why: `Rewriting or copying documents to fit the new schema skips document validation, because the old validator rejects the new shape. MongoDB refused it with error ${MONGO_UNAUTHORIZED} (${String(codeName)}). Grant the user the bypassDocumentValidation action on the database, for example with the dbAdmin or restore role. ${rerunText('Then run the command again', before)}`,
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

const MONGO_CONVERSION_FAILURE = 241;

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
const INDEX_OPTIONS_CONFLICT = 85;
const INDEX_KEY_SPECS_CONFLICT = 86;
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
function rewriteErrorFix(mongoCode: number, reason: string, before: Ran): string | undefined {
  if (mongoCode !== MONGO_DUPLICATE_KEY) return undefined;
  const index = /index: (\S+)/.exec(reason)?.[1];
  const named = index === undefined ? 'a unique index' : `unique index ${JSON.stringify(index)}`;
  return `The rewrite would give two documents the same value under ${named}. ${rerunText('Change or remove the documents that would collide, then run the command again', before)}`;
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

/**
 * The failure when an after-check found an index in the list, the index is not finished, and MongoDB refuses the command that would finish it: `refusal` is a missing right or a conflict, and `found` the index as the schema has it now, if it still does.
 */
function unfinishedIndexFailure(
  op: MongoMigrationPlanOperation,
  command: CreateIndexCommand,
  refusal: object,
  found: MongoSchemaIndex | undefined,
  before: Ran,
): MongoMigrationRunnerResult {
  const index = `index ${indexNameOf(command)} on collection ${command.collection}`;
  const missingOnShards = found?.missingOnShards;
  const lacksRight = isUnauthorizedError(refusal)
    ? `The user lacks the createIndex right on ${refusedDatabase(refusal)}, which the built-in role readWrite includes.`
    : undefined;
  const reason = lacksRight ?? 'MongoDB has the index with other options than this op gives it.';
  const lacksRightOn = isUnauthorizedError(refusal) ? refusedDatabase(refusal) : undefined;
  const stopped = (
    state: string,
    why: string | undefined,
    unfinished: Parameters<typeof unfinishedIndexSteps>[0],
    ran = before,
  ) =>
    runnerFailure('MIGRATION.EXECUTION_FAILED', `Op ${op.id} stopped: ${state}`, {
      ...ifDefined('why', why),
      ...unfinishedIndexSteps(unfinished, lacksRightOn, rerunCondition(ran)),
      meta: {
        operationId: op.id,
        mongoCode: Reflect.get(refusal, 'code'),
        index: indexNameOf(command),
        collection: command.collection,
        ...ifDefined('missingOnShards', missingOnShards),
      },
    });
  if (found === undefined) {
    return stopped(
      `${index} is no longer listed`,
      joinedSentences([
        'Its build failed, for example because documents hold the same value, or somebody dropped it.',
        lacksRight === undefined
          ? 'The next run creates it.'
          : `${lacksRight} So the next run cannot create it.`,
        repeatedOperationsText(before),
      ]),
      'gone',
    );
  }
  if (missingOnShards !== undefined) {
    // Once every shard has its only index, the next run skips the operation, so it repeats none of its steps.
    const creates = op.execute.filter(({ command }) => command instanceof CreateIndexCommand);
    const earlier = creates.length > 1 ? before : { ...before, repeatsStopped: false };
    return stopped(
      `${index} is missing on ${missingOnShards.length === 1 ? 'shard' : 'shards'} ${missingOnShards.join(', ')}`,
      joinedSentences([
        `An index is missing on a shard when its build failed there, for example because documents hold the same value. ${reason} So the run cannot create it there, and goes on only once every shard has the index with the same options.`,
        repeatedOperationsText(
          earlier,
          'If another index of this op is not finished, the next run',
        ),
      ]),
      'missingOnShards',
      earlier,
    );
  }
  return stopped(
    `MongoDB has not finished building ${index}`,
    joinedSentences([
      `The build can still fail, and MongoDB then removes the index. ${reason} So the run cannot wait for the build, and goes on only once it has ended.`,
      repeatedOperationsText(before, 'If the build fails, the next run'),
    ]),
    'building',
  );
}

function createsIndex(operation: MongoMigrationPlanOperation): boolean {
  return operation.execute.some(({ command }) => command instanceof CreateIndexCommand);
}

function isUnauthorizedError(error: unknown): error is object {
  return refusedByServer(error) && Reflect.get(error, 'code') === MONGO_UNAUTHORIZED;
}

/** The failure when the database user may not create an index the database does not have. */
function createIndexUnauthorizedFailure(
  op: MongoMigrationPlanOperation,
  command: CreateIndexCommand,
  error: object,
  before: Ran,
): MongoMigrationRunnerResult {
  const index = indexNameOf(command);
  return runnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Op ${op.id} failed: the database user may not create index ${index} on collection ${command.collection}`,
    {
      ...ifDefined(
        'why',
        joinedSentences([
          `The user lacks the createIndex right on ${refusedDatabase(error)}, which the built-in role readWrite includes. The run goes on once the user has the right, or once somebody else has built the index.`,
          repeatedOperationsText(before),
        ]),
      ),
      meta: {
        operationId: op.id,
        mongoCode: MONGO_UNAUTHORIZED,
        index,
        collection: command.collection,
      },
      ...createIndexRightSteps(refusedDatabase(error), rerunCondition(before)),
    },
  );
}

/** The server's refusal of an index because it holds one with that name or those keys that it calls different. */
function isIndexConflictError(error: unknown): error is object {
  if (!refusedByServer(error)) return false;
  const code = Reflect.get(error, 'code');
  return code === INDEX_OPTIONS_CONFLICT || code === INDEX_KEY_SPECS_CONFLICT;
}

function indexNameOf(command: CreateIndexCommand): string {
  return command.name ?? defaultMongoIndexName(command.keys);
}

/** The database MongoDB names in its refusal of a command the user lacks the right for. */
function refusedDatabase(error: object): string {
  const named = /not authorized on (\S+) to execute/.exec(
    String(Reflect.get(error, 'message')),
  )?.[1];
  return named === undefined ? 'the database' : `database ${named}`;
}

function indexBuildFailure(
  op: MongoMigrationPlanOperation,
  command: CreateIndexCommand,
  error: object,
  backfill: (fields: readonly string[]) => readonly string[],
  source: OperationSource,
  before: Ran,
): MongoMigrationRunnerResult {
  const reason = mongoErrorText(error);
  const duplicate = /dup key: (\{.*\})/.exec(reason)?.[1];
  const index = indexNameOf(command);
  const lacking = nullKeyFields(error);
  const why = joinedSentences([
    lacking.length === 0
      ? 'A document without the field counts as holding null.'
      : `The documents that collide lack ${quotedList(lacking)} or hold null in ${lacking.length === 1 ? 'it' : 'them'}, and a document without the field counts as holding null.`,
    'The index can be built once no two documents hold the same value of the indexed fields.',
    repeatedOperationsText(before),
  ]);
  return runnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Operation ${op.id} failed: the unique index ${index} cannot be built, because two documents in collection ${command.collection} hold the same value${duplicate === undefined ? '' : ` ${duplicate}`}`,
    {
      ...ifDefined('why', why),
      ...repeatedValuesSteps({
        source,
        collection: command.collection,
        statements: backfill(lacking),
        rerunOnlyIf: rerunCondition(before),
      }),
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

/** Where a data operation runs: its index in the plan's operations, the destination contract, and those operations. */
interface DmlPosition {
  readonly operationIndex: number;
  /** The index of the first operation of its migration. */
  readonly migrationStart: number;
  /** Where the operation comes from, which decides whether the advice can name a migration.ts. */
  readonly source: OperationSource;
  readonly contract: MongoContract;
  readonly plan: readonly AnyMongoMigrationOperation[];
  /** See {@link Ran.skips}. */
  readonly skips: boolean;
  readonly ownSteps: boolean;
  /** Whether the operation is the Prisma contract space's, whose thrown errors {@link prismaContractSpaceThrownFailure} reads. */
  readonly prismaContractSpace: boolean;
}

/** The steps for before-checks that have no remedy of their own: what has to hold, and the way when the migration is wrong. */
function checkRemedy(
  checks: readonly { readonly description: string }[],
  source: OperationSource,
): readonly NextAction[] {
  const holds = `Change the database so that this holds: ${checks.map(({ description }) => description).join('; ')}. Then run the command again`;
  return source === 'appMigration'
    ? [
        choice(holds),
        edit('If the migration is wrong and no database has finished it, correct its migration.ts'),
        runMigrationTs(CORRECTED_MIGRATION_TS),
        choice('Once the corrected migration.ts has run, run the command again'),
      ]
    : [choice(`${holds}. Only a new version of the extension can change its migration`)];
}

/** The operations of `position`'s migration before index `end`: those of an earlier migration do not run again. */
function ranBefore(
  position: Pick<DmlPosition, 'operationIndex' | 'migrationStart' | 'plan' | 'skips' | 'ownSteps'>,
  end = position.operationIndex,
): Ran {
  const { plan, migrationStart, skips, ownSteps } = position;
  return { operations: plan.slice(migrationStart, end), skips, ownSteps };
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
function copyRejectedWhy(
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
): string {
  const name =
    target.database === undefined ? target.collection : `${target.database}.${target.collection}`;
  const written =
    target.stage === '$merge'
      ? `Documents the copy wrote before the error stay in collection ${name}, and the copy runs again on a re-run.`
      : `Collection ${name} is as it was: an $out stage replaces it only when the whole pipeline succeeds.`;
  const bypass = `in the migration's migration.ts, add { bypassDocumentValidation: true } as the last argument of the copy's rawAggregate call`;
  const node = 'run that migration.ts with node; then run the command again';
  const pipeline = `change the pipeline in the migration's migration.ts so the documents it writes fit the validator; then ${node}`;
  const renamed = (collection: string) =>
    collection === target.collection ? '' : `, as collection ${collection}`;
  const orPipeline = !failure.document.findable
    ? pipeline
    : `fix that document in its source and run the command again, or ${pipeline}`;
  const fitsByBypass =
    source === 'appMigration' && (later.kind === 'replaced' || later.kind === 'removed');
  const document =
    failure.document.text === '' && !fitsByBypass ? failure.unidentified : failure.document.text;
  const advice = (() => {
    if (source !== 'appMigration') {
      const fix = failure.document.findable
        ? 'Fix that document in its source so it fits the validator'
        : 'Fix the documents the copy reads so they fit the validator';
      return `${noMigrationTs(source)}${fix}; then run the command again.`;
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
  return `MongoDB error ${failure.mongoError}: ${failure.reason}.${document} ${written} ${advice}`;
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
): MongoMigrationRunnerResult | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const mongoCode: unknown = Reflect.get(error, 'code');
  if (typeof mongoCode !== 'number') return undefined;
  const codeName: unknown = Reflect.get(error, 'codeName');
  const mongoError = typeof codeName === 'string' ? `${mongoCode} (${codeName})` : `${mongoCode}`;
  const reason = mongoErrorText(error);
  if (op.operationClass === 'data') {
    const target = mongoCode === MONGO_DOCUMENT_VALIDATION ? copyTargetOf(plan) : undefined;
    if (target !== undefined) {
      const name =
        target.database === undefined
          ? target.collection
          : `${target.database}.${target.collection}`;
      return runnerFailure(
        'MIGRATION.EXECUTION_FAILED',
        `Operation ${op.id} failed: the validator of collection ${name} rejected a document ${target.stage === '$merge' ? 'the copy' : 'the $out stage'} wrote`,
        {
          why: copyRejectedWhy(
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
          ),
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
    if (copy?.stage === '$out' && isWriteConcernError(error)) return undefined;
    if (copy !== undefined) {
      const name =
        copy.database === undefined ? copy.collection : `${copy.database}.${copy.collection}`;
      const written =
        copy.stage === '$merge'
          ? `Documents the copy wrote before the error stay in collection ${name}.`
          : `Collection ${name} is as it was: an $out stage replaces it only when the whole pipeline succeeds.`;
      return runnerFailure(
        'MIGRATION.EXECUTION_FAILED',
        `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
        {
          why: `${written} ${position.source === 'appMigration' ? "Fix what MongoDB names; when it comes from the copy, change its pipeline in the migration's migration.ts; then run that migration.ts with node." : `${noMigrationTs(position.source)}Fix what MongoDB names in the database.`} ${rerunText('Then run the command again', ranBefore(position, position.operationIndex + 1))}`,
          meta: {
            operationId: op.id,
            mongoCode,
            ...(typeof codeName === 'string' ? { codeName } : {}),
            collection: name,
          },
        },
      );
    }
    return mongoCode === MONGO_CONVERSION_FAILURE
      ? runnerFailure(
          'MIGRATION.EXECUTION_FAILED',
          `Operation ${op.id} failed: its update met a value MongoDB cannot convert`,
          {
            why: `MongoDB stopped the data transform's update: ${reason}. Documents it updated before that value stay updated. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. ${updateRerunText(op, plan)} ${position.source === 'appMigration' ? rerunText("Fix the update in the migration's migration.ts; then run that migration.ts with node; then run the command again", ranBefore(position, position.operationIndex + 1)) : `${noMigrationTs(position.source)}${rerunText('Fix the value MongoDB names in the database; then run the command again', ranBefore(position, position.operationIndex + 1))}`}`,
            meta: { operationId: op.id, mongoCode },
          },
        )
      : runnerFailure(
          'MIGRATION.EXECUTION_FAILED',
          `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
          {
            why: `Documents the update changed before the error stay changed. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. ${updateRerunText(op, plan)} ${position.source === 'appMigration' ? "Fix what MongoDB names; when it comes from the update, change it in the migration's migration.ts; then run that migration.ts with node." : `${noMigrationTs(position.source)}Fix what MongoDB names in the database.`} ${rerunText('Then run the command again', ranBefore(position, position.operationIndex + 1))}`,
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
        why: `Documents the delete removed before the error stay removed. ${rerunText('Fix what MongoDB names, then run the command again', ranBefore(position))}`,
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
    const fix = rewriteErrorFix(mongoCode, reason, ranBefore(position));
    return runnerFailure(
      'MIGRATION.EXECUTION_FAILED',
      `Operation ${op.id} failed: MongoDB error ${mongoError}: ${reason}`,
      {
        why: [
          'Documents the rewrite changed before the error stay changed.',
          ...(fix === undefined ? [] : [fix]),
        ].join(' '),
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
      why: `MongoDB's $convert met a value of field "${named}" it cannot cast to ${cast.to}: ${reason}. Documents cast before that value stay cast, and a re-run casts the rest. Until it does, a document already cast holds a type the collection's current validator does not allow, so updates to it fail.`,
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

/** What a failure that stopped a run says after its own why. `concurrentChange` names what another command changed when that is the failure. */
function adviceAfterStop(
  progress: Readonly<ApplyProgress>,
  space: string,
  concurrentChange?: 'signature' | 'policies',
): string | undefined {
  const { foundAfterStop } = progress;
  const signatureMoved = foundAfterStop?.of === 'signature' ? 'signature' : undefined;
  return joinedSentences([
    outCopyRerunText(progress),
    recordedMigrationsText(progress, space, concurrentChange ?? signatureMoved),
    foundAfterStop?.why,
  ]);
}

/** The same failure, with `lead` before its why. */
function withLead(
  failure: MongoMigrationRunnerFailure,
  lead: string | undefined,
): MongoMigrationRunnerFailure {
  if (lead === undefined) return failure;
  const led = migrationRunnerFailure(failure.code, failure.message, {
    why: failure.why === undefined ? lead : `${lead} ${failure.why}`,
    meta: failure.meta,
    ...ifDefined('cause', failure.cause),
  });
  if (failure.stack !== undefined) led.stack = failure.stack;
  return led;
}

function joinedSentences(texts: readonly (string | undefined)[]): string | undefined {
  const present = texts.filter((text) => text !== undefined);
  return present.length === 0 ? undefined : present.join(' ');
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

/** A space's apply, with all the options of the run. */
interface SpaceRun extends SpaceApply {
  readonly options: MongoMigrationRunnerExecuteOptions;
}

type SpaceApplyResult = Result<MigrationRunnerPerSpaceSuccessValue, MongoMigrationRunnerFailure>;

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

export class MongoMigrationRunner {
  constructor(private readonly deps: MongoRunnerDependencies) {}

  async execute(options: MongoMigrationRunnerExecuteOptions): Promise<MongoMigrationRunnerResult> {
    const progress = newApplyProgress();
    const space = spaceOfPlan(options.plan);
    const prismaContractSpace = isPrismaContractSpace(space);
    const releaseCandidateAtStart = prismaContractSpace
      ? await this.releaseCandidateCollectionExists()
      : undefined;
    let result: SpaceApplyResult;
    try {
      result = await this.apply(options, progress);
    } catch (thrown) {
      if (isInvariantError(thrown)) throw thrown;
      const copyText = outCopyRerunText(progress);
      const { operations, finished, inFlight } = progress;
      const stopped = operations[inFlight ? finished : finished - 1];
      if (stopped === undefined) throw thrown;
      const ofExtension = !prismaContractSpace && space !== APP_SPACE_ID;
      const error = namingOperation(thrown, stopped, ofExtension);
      // An error that neither MongoDB nor its driver raised, such as one of a callback, is not known to be a failed migration, so it is passed on as it is (ADR 245), also during or after a copy. A structured error is known: it keeps its code, and the advice is added to its why.
      const reported =
        isMongoError(error) ||
        (isStructuredError(error) &&
          (copyText !== undefined ||
            inFlight ||
            progress.recording.length > 0 ||
            progress.recorded.length > 0));
      const copy =
        copyText === undefined && inFlight && isMongoError(error)
          ? copyTargetOfTransform(stopped)
          : undefined;
      if (prismaContractSpace && isMongoError(error)) {
        const removedDuringRun =
          releaseCandidateAtStart === true &&
          (await this.releaseCandidateCollectionExists()) === false;
        result = notOk(prismaContractSpaceThrownFailure(stopped, error, removedDuringRun));
      } else if (copy !== undefined) {
        result = notOk(thrownCopyFailure(stopped, error, copy, runSkips(options.executionChecks)));
      } else if (!reported) {
        throw error;
      } else if (isStructuredError(error)) {
        const text = adviceAfterStop(progress, space);
        if (text === undefined) throw error;
        const beside = stopBesideOtherCommand(error.message, error, progress);
        throw rewritten(error, {
          why: withSentence(joinedSentences([beside?.lead, error.why]), text),
          ...beside?.advice,
        });
      } else {
        result = notOk(
          thrownFailure(stopped, error, !inFlight, {
            operations: operationsThatMayHaveRun(progress),
            skips: runSkips(options.executionChecks),
            ownSteps: false,
          }),
        );
      }
    }
    if (result.ok) return ok({ ...result.value, changedDatabase: progress.changedDatabase });
    const { failure } = result;
    const refusal =
      unrecordedStop(failure, progress, space, options.policiesInForce) ??
      stopAfterUnsignedStart(failure, progress, space);
    const beside = stopBesideOtherCommand(failure.message, refusal?.advice ?? failure, progress);
    const reported = withDatabaseUnchanged(
      withAdvice(
        withLead(failure, joinedSentences([beside?.lead, refusal?.why])),
        adviceAfterStop(progress, space, concurrentChangeOf(failure)),
      ),
      databaseIsUnchanged(options, progress),
    );
    const { fix, nextActions } = beside?.advice ?? refusal?.advice ?? failure;
    return notOk(
      Object.assign(reported, {
        ...ifDefined('fix', fix),
        ...ifDefined('nextActions', nextActions),
      }),
    );
  }

  /** Applies the plan's migrations one after the other, recording in `progress` how far it got. */
  private async apply(
    options: MongoMigrationRunnerExecuteOptions,
    progress: ApplyProgress,
  ): Promise<SpaceApplyResult> {
    const { prismaCollectionOps } = this.deps;
    const space = spaceOfPlan(options.plan);
    const operations = readPlanOperations(options);
    const migrations = plannedMigrationsOf(options.plan, options.migrationEdges);
    progress.operations = operations;
    progress.migrations = migrations;

    const policyCheck = this.enforcePolicyCompatibility(options.policy, operations);
    if (policyCheck) return policyCheck;

    const signature = await prismaCollectionOps.readSignature(space);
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

    const planStart = signatureNotAtPlanStart(signature, options.plan, progress);
    if (planStart !== undefined) return notOk(planStart);
    const dropAfterRename = await dropOfRenamedCollection(
      operations,
      migrations,
      {
        inspection: this.deps.inspectionExecutor,
        countDocuments: (collection) => this.countDocuments(collection),
        databaseOf: (collection) => this.databaseOf(collection),
      },
      space,
    );
    if (dropAfterRename !== undefined) return notOk(dropAfterRename);
    progress.startedAt = signature?.storageHash ?? null;

    if (!isPrismaContractSpace(space) && operations.length > 0) {
      await this.deps.assertIndexBuildsReadable?.();
    }

    const run: SpaceRun = { options, space, progress, signature, foundDone: [] };
    let operationsExecuted = 0;
    for (const migration of migrations) {
      const applied = await this.applyMigration(
        run,
        migration,
        migration === migrations.at(-1),
      ).catch((error: unknown) => {
        throw unreadableSchema(error, run, migration);
      });
      if (!applied.ok) return applied;
      operationsExecuted += applied.value.operationsExecuted;
    }
    return ok({ operationsPlanned: operations.length, operationsExecuted });
  }

  /**
   * Runs one migration's operations and records it, so that no later run repeats it: a check describes the database right after its own operation, and a later migration may change that on purpose. Only the last migration is followed by a check of the whole schema, whose contract the runner has, and by the write of the policies.
   */
  private async applyMigration(
    run: SpaceRun,
    migration: PlannedMigration,
    last: boolean,
  ): Promise<SpaceApplyResult> {
    const { options, space, progress } = run;
    const { prismaCollectionOps } = this.deps;
    const ran = await this.runOperations(run, migration);
    if (!ran.ok) return ran;

    const destination = signatureAfter(run, [...run.foundDone, migration]);
    // Divergence from the SQL runners (postgres/sqlite): those runners gate the no-op skip on
    // `isSelfEdge` (origin === destination) only, so a non-self-edge `db update` that introspects
    // as a no-op still writes a ledger entry. Mongo skips even those.
    const isNoOp = ran.value.operationsExecuted === 0 && signatureHolds(run.signature, destination);
    const databasePolicies = last ? options.databasePolicies : undefined;

    if (last && !isPrismaContractSpace(space) && (!isNoOp || databasePolicies !== undefined)) {
      const verified = await this.verifySpaceSchema(options);
      if (verified !== undefined) return verified;
    }

    const foundDone =
      !last &&
      run.signature === null &&
      !progress.operationsChangedDatabase &&
      !isPrismaContractSpace(space);
    if (foundDone) {
      run.foundDone = [...run.foundDone, migration];
    } else if (!isNoOp) {
      const { edge } = migration;
      if (edge !== undefined && edge.from === edge.to) {
        const moved = await signatureMovedSinceRead(prismaCollectionOps, run, migration);
        if (moved !== undefined) return notOk(moved);
      }
      const failure = await recordMigrations(prismaCollectionOps, run, [
        ...run.foundDone,
        migration,
      ]);
      if (failure !== undefined) return notOk(failure);
    }
    progress.current += 1;
    progress.skipped = 0;

    if (databasePolicies !== undefined) {
      progress.recordWriteUnresolved = true;
      const policiesFailure = await recordDatabasePolicies(
        prismaCollectionOps,
        databasePolicies,
        options.policiesInForce,
      );
      progress.recordWriteUnresolved = false;
      if (policiesFailure !== undefined) return notOk(policiesFailure);
      progress.changedDatabase = true;
      const signatureMoved = await signatureMovedAfterPolicies(
        prismaCollectionOps,
        space,
        destination.storageHash,
      );
      if (signatureMoved !== undefined) return notOk(signatureMoved);
    } else if (!foundDone && !isNoOp && options.policiesInForce !== undefined) {
      const policiesMoved = await policiesMovedAfterSignature(
        prismaCollectionOps,
        options.policiesInForce,
      );
      if (policiesMoved !== undefined) return notOk(policiesMoved);
    }
    return ran;
  }

  private async runOperations(
    run: SpaceRun,
    migration: PlannedMigration,
  ): Promise<SpaceApplyResult> {
    const { options, progress } = run;
    const { start, end } = migration;
    const operations = progress.operations.slice(start, end);
    let operationsExecuted = 0;
    for (const [position, operation] of operations.entries()) {
      const operationIndex = start + position;
      const signatureMoved = await signatureMovedSinceRead(
        this.deps.prismaCollectionOps,
        run,
        migration,
      );
      if (signatureMoved !== undefined) return notOk(signatureMoved);
      progress.copyCounts = undefined;
      progress.copyCounts = await this.copyCountsBefore(operation);
      progress.inFlightMayHaveWritten = false;
      options.callbacks?.onOperationStart?.(operation);
      let failed: MongoMigrationRunnerResult | undefined;
      try {
        const result = isMongoDmlOperation(operation)
          ? await this.runDmlOperation(run, migration, operation, operationIndex)
          : await this.executeDdlOperation(run, migration, operation, operationIndex);
        failed = result.failure;
        if (failed === undefined) {
          if (result.executed) operationsExecuted += 1;
          else progress.skipped += 1;
          progress.finished = operationIndex + 1;
        }
      } catch (error) {
        progress.inFlight = true;
        await this.recordFoundDoneAfterStop(run, error);
        throw error;
      } finally {
        await this.reportOperation(run, operation, progress.finished > operationIndex);
      }
      if (failed !== undefined) {
        await this.recordFoundDoneAfterStop(run, failed.assertNotOk());
        return failed;
      }
      if (progress.operationsChangedDatabase) {
        const failure = await recordFoundDone(this.deps.prismaCollectionOps, run);
        if (failure !== undefined) return notOk(failure);
      }
    }
    return ok({ operationsPlanned: operations.length, operationsExecuted });
  }

  /** Reports the operation to the caller. An error of the caller's callback stops the run like one of an operation. */
  private async reportOperation(
    run: SpaceRun,
    operation: AnyMongoMigrationOperation,
    finished: boolean,
  ): Promise<void> {
    try {
      reportCompleted(run.options, operation, finished);
    } catch (error) {
      await this.recordFoundDoneAfterStop(run, error);
      throw error;
    }
  }

  /** Records the migrations found done when the operation that stopped may have changed the database. The stop is what the user has to act on, so what this write finds, or an error of it that has a name, is added to the stop. An error nobody named is thrown (ADR 245), together with the stop. */
  private async recordFoundDoneAfterStop(run: SpaceRun, stop: unknown): Promise<void> {
    const { operationsChangedDatabase, inFlight, inFlightMayHaveWritten } = run.progress;
    if (!operationsChangedDatabase && !(inFlight && inFlightMayHaveWritten)) return;
    try {
      const failure = await recordFoundDone(this.deps.prismaCollectionOps, run);
      const of = failure === undefined ? undefined : concurrentChangeOf(failure);
      if (failure?.why !== undefined && of !== undefined) {
        run.progress.foundAfterStop = {
          of,
          why: failure.why,
          ...ifDefined('nextActions', failure.nextActions),
        };
      }
    } catch (error) {
      if (isInvariantError(error)) throw error;
      if (!isStructuredError(error) && !isMongoError(error)) {
        throw new AggregateError(
          [error, stop],
          `${messageOf(error)} This happened while the run recorded the migrations it had found done, after it had stopped: ${messageOf(stop)}`,
        );
      }
      const why = isStructuredError(error) ? error.why : undefined;
      run.progress.foundAfterStop = {
        of: 'record',
        why: `Recording the migrations found done stopped, too: ${messageOf(error)}${why === undefined ? '' : ` ${why}`}`,
      };
    }
  }

  private runDmlOperation(
    run: SpaceRun,
    migration: PlannedMigration,
    operation: MongoDmlOperation,
    operationIndex: number,
  ): Promise<{ executed: boolean; failure?: MongoMigrationRunnerResult }> {
    const { options, space, progress } = run;
    const checks = options.executionChecks;
    return this.executeDmlOperation(
      operation,
      this.deps.adapter,
      this.deps.driver,
      new FilterEvaluator(),
      checks?.idempotencyChecks !== false,
      checks?.prechecks !== false,
      checks?.postchecks !== false,
      progress,
      {
        operationIndex,
        migrationStart: migration.start,
        contract: options.destinationContract,
        plan: progress.operations,
        skips: runSkips(checks),
        ownSteps: givesOwnSteps(progress, space),
        prismaContractSpace: isPrismaContractSpace(space),
        source: sourceOf({ space, dirName: migrationNameOf(migration) }),
      },
    );
  }

  private async executeDdlOperation(
    run: SpaceRun,
    migration: PlannedMigration,
    operation: MongoMigrationPlanOperation,
    operationIndex: number,
  ): Promise<{ executed: boolean; failure?: MongoMigrationRunnerResult }> {
    const { inspectionExecutor, executeDdl } = this.deps;
    const { options, space, progress } = run;
    const checks = options.executionChecks;
    const skips = runSkips(checks);
    const filterEvaluator = new FilterEvaluator();
    const position = {
      operationIndex,
      migrationStart: migration.start,
      plan: progress.operations,
      skips,
      ownSteps: givesOwnSteps(progress, space),
    };
    const before = ranBefore(position);

    const runStep = async (
      command: AnyMongoDdlCommand,
      ran: Ran,
      repeated = false,
    ): Promise<MongoMigrationRunnerResult | undefined> => {
      try {
        await executeDdl(command);
        return undefined;
      } catch (error) {
        if (!refusedByServer(error)) {
          progress.inFlightMayHaveWritten = true;
          throw error;
        }
        if (!(command instanceof CreateIndexCommand)) throw error;
        if (isUnauthorizedError(error) && !repeated) {
          progress.refusalBringsEveryStep = true;
          return createIndexUnauthorizedFailure(operation, command, error, ran);
        }
        if (!isDuplicateKeyError(error)) throw error;
        const inPlace = await this.collectionInPlace(command.collection);
        progress.refusalBringsEveryStep = true;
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
          sourceOf({ space, dirName: migrationNameOf(migration) }),
          ran,
        );
      }
    };

    const isDone = () =>
      this.allChecksSatisfied(operation.postcheck, inspectionExecutor, filterEvaluator);
    if (skips && (await isDone())) {
      const ran = withStepsOfStopped(before, operation.execute);
      progress.waitMayRepeatSteps = ran.repeatsStopped === true;
      const failure = await this.waitForIndexBuilds(operation, progress, ran, (command) =>
        runStep(command, ran, true),
      );
      progress.waitMayRepeatSteps = false;
      if (failure !== undefined) return { executed: false, failure };
      if (!createsIndex(operation) || (await isDone())) return { executed: false };
    }

    if (checks?.prechecks !== false) {
      const failing = await this.firstFailingCheck(
        operation.precheck,
        inspectionExecutor,
        filterEvaluator,
      );
      if (failing !== undefined) {
        const failedCheck = failedCheckOf(operation.id, 'precheck', failing);
        const source: MigrationOfOperation = { space, dirName: migrationNameOf(migration) };
        return {
          executed: false,
          failure:
            renameTargetExistsRefusal(operation, failing, before, source) ??
            (await createTargetExistsRefusal(operation, failing, before, source, (collection) =>
              this.optionsInPlace(collection),
            )) ??
            uncheckedCreateRefusal(
              operation,
              failing,
              before,
              options.policiesInForce,
              !changedSinceUnsignedStart(progress),
              source,
            ) ??
            (await this.sameIndexRefusal(
              run,
              migration,
              operation,
              failing,
              filterEvaluator,
              before,
            )) ??
            (await this.documentsFailingValidatorRefusal(
              operation,
              failing,
              options.destinationContract,
              { ...position, migration: source },
            )) ??
            precheckRefusal(
              `Operation ${operation.id} failed during precheck: ${failing.description}`,
              before,
              {
                why: failedPrecheckWhy(failedCheck),
                cause: failedPrecheckWhy(failedCheck),
                remedy: checkRemedy([failing], sourceOf(source)),
              },
              { failedCheck },
            ),
        };
      }
    }

    for (const [stepIndex, step] of operation.execute.entries()) {
      progress.inFlightMayHaveWritten = stepIndex > 0;
      const ran = withStepsOfStopped(before, operation.execute.slice(0, stepIndex));
      const failure = await runStep(step.command, ran);
      if (failure !== undefined) return { executed: false, failure };
      noteOperationChange(progress);
    }

    if (checks?.postchecks !== false) {
      const failing = await this.firstFailingCheck(
        operation.postcheck,
        inspectionExecutor,
        filterEvaluator,
      );
      if (failing !== undefined) {
        const failedCheck = failedCheckOf(operation.id, 'postcheck', failing);
        return {
          executed: false,
          failure: runnerFailure(
            'MIGRATION.POSTCHECK_FAILED',
            `Operation ${operation.id} failed during postcheck: ${failing.description}`,
            {
              why: failedPostcheckWhy(failedCheck),
              meta: { operationId: operation.id, failedCheck },
            },
          ),
        };
      }
    }
    return { executed: true };
  }

  /**
   * Repeats the `createIndex` steps, and no other, of an operation whose after-checks already hold, for each index that is in the list now, because the list also has an index whose build has not ended. An index that is not in the list is left alone: the operation may have dropped it again. The same `createIndexes` waits for the build and reports its failure; for a finished index it changes nothing. The index on `_id` is left out: every collection has it from its creation, and introspection does not list it. See ADR 188, "An index that is still being built". MongoDB refuses the command when the user may not create indexes, or when it calls the listed index a different one though the check accepts it, such as a hidden one. The schema read from the database then says whether the index is finished.
   */
  private async waitForIndexBuilds(
    operation: MongoMigrationPlanOperation,
    progress: ApplyProgress,
    before: Ran,
    repeatStep: (command: CreateIndexCommand) => Promise<MongoMigrationRunnerResult | undefined>,
  ): Promise<MongoMigrationRunnerResult | undefined> {
    for (const { command } of operation.execute) {
      if (!(command instanceof CreateIndexCommand)) continue;
      if (indexNameOf(command) === ID_INDEX_NAME) continue;
      if (!(await this.isListed(command))) continue;
      try {
        const failed = await repeatStep(command);
        if (failed !== undefined) return failed;
      } catch (error) {
        if (!isIndexConflictError(error) && !isUnauthorizedError(error)) throw error;
        const index = await this.indexAsRead(command);
        if (index === undefined || index.building || index.missingOnShards) {
          progress.refusalBringsEveryStep = true;
          return unfinishedIndexFailure(operation, command, error, index, before);
        }
      }
    }
    return undefined;
  }

  /** Whether the list of the collection's indexes has the one `command` creates, finished or not. */
  private async isListed(command: CreateIndexCommand): Promise<boolean> {
    const indexes = await this.deps.inspectionExecutor.listIndexes(
      new ListIndexesCommand(command.collection),
    );
    return indexes.some(({ name }) => name === indexNameOf(command));
  }

  /** The index as introspection reads it, or `undefined` when the database does not have it. */
  private async indexAsRead(command: CreateIndexCommand): Promise<MongoSchemaIndex | undefined> {
    const schema = await this.deps.introspectSchema();
    return schema
      .collection(command.collection)
      ?.indexes.find(({ name }) => name === indexNameOf(command));
  }

  /** {@link indexUnderOtherNameRefusal}, {@link unwrittenCollationRefusal} or {@link idIndexRefusal}, when `failed` is a createIndex's check that found an index under another name. Of several it found, the one whose collation does not differ in a field the call leaves out is the same index. None for an operation that creates several indexes: nothing says which of them the check is about. Nor for a check that a user wrote about another index than the one to create. */
  private async sameIndexRefusal(
    { options, space, progress }: SpaceRun,
    migration: PlannedMigration,
    operation: MongoMigrationPlanOperation,
    failed: MongoMigrationCheck,
    filterEvaluator: FilterEvaluator,
    before: Ran,
  ): Promise<MongoMigrationRunnerResult | undefined> {
    const [create, ...otherCreates] = operation.execute.flatMap(({ command }) =>
      command instanceof CreateIndexCommand ? [command] : [],
    );
    if (
      create === undefined ||
      otherCreates.length > 0 ||
      !(failed.source instanceof ListIndexesCommand) ||
      failed.source.collection !== create.collection ||
      failed.expect !== 'notExists'
    ) {
      return undefined;
    }
    const { inspectionExecutor } = this.deps;
    const matches = await this.inspectionMatches(
      failed.filter,
      failed.source,
      inspectionExecutor,
      filterEvaluator,
    );
    const unwrittenIn = (collation: MongoCollation | undefined, index: Record<string, unknown>) =>
      unwrittenCollationDifferences(collation, index['collation']);
    const live =
      matches.find((index) => unwrittenIn(create.collation, index).length === 0) ?? matches[0];
    const found: unknown = live?.['name'];
    if (live === undefined || typeof found !== 'string' || found === indexNameOf(create)) {
      return undefined;
    }
    const onId = found === ID_INDEX_NAME;
    const isSame = onId
      ? create.keys.length === 1 && create.keys[0]?.field === '_id'
      : await this.evaluateChecks(
          indexChecks(create.collection, create.keys, { ...create, name: found }),
          inspectionExecutor,
          filterEvaluator,
        );
    if (!isSame) return undefined;
    const later = laterOnCollection(progress, create.collection, found);
    const contractIndex = contractToMongoSchemaIR(options.destinationContract)
      .collection(later.collection)
      ?.indexes.find(({ name, keys }) =>
        onId ? keys.length === 1 && keys[0]?.field === '_id' : name === found,
      );
    const inContract = contractIndex !== undefined;
    const unwritten = unwrittenIn(create.collation, live);
    const asInContract =
      contractIndex !== undefined &&
      (await this.evaluateChecks(
        indexChecks(
          create.collection,
          contractIndex.keys,
          schemaIndexToCreateIndexOptions(contractIndex),
        ),
        inspectionExecutor,
        filterEvaluator,
      ));
    const wrongName =
      contractIndex !== undefined &&
      !later.createsIndex &&
      (indexLookupKey(create) === indexLookupKey(contractIndex) ||
        (asInContract &&
          unwritten.length === 0 &&
          unwrittenIn(contractIndex.collation, live).length === 0));
    const mayHoldBoth = !onId && !wrongName && unwritten.length > 0;
    const source = sourceOf({ space, dirName: migrationNameOf(migration) });
    const existing: ExistingIndex = {
      source,
      before,
      inContract,
      asInContract,
      wrongName,
      droppedLater: later.dropsIndex,
    };
    progress.refusalBringsEveryStep = true;
    if (onId) return idIndexRefusal(operation, create, existing);
    return mayHoldBoth
      ? unwrittenCollationRefusal(operation, create, found, unwritten, existing)
      : indexUnderOtherNameRefusal(operation, create, found, existing);
  }

  /**
   * Checks the space's schema after its operations ran, against the full live database, with the `extra` findings for collections a sibling space owns dropped by the `scopeVerifyResult` the target descriptor's `execute` injects.
   */
  private async verifySpaceSchema(
    options: MongoMigrationRunnerExecuteOptions,
  ): Promise<MongoMigrationRunnerResult | undefined> {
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

  private async executeDmlOperation(
    op: MongoDmlOperation,
    adapter: MongoAdapter,
    driver: MongoQueryable,
    filterEvaluator: FilterEvaluator,
    runIdempotency: boolean,
    runPrechecks: boolean,
    runPostchecks: boolean,
    progress: ApplyProgress,
    position: DmlPosition,
  ): Promise<{ executed: boolean; failure?: MongoMigrationRunnerResult }> {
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
            precheckRefusal(
              `Operation ${op.id} failed during precheck`,
              before,
              {
                why: undefined,
                cause: `Before op ${op.id} runs, it checks: ${op.precheck.map(({ description }) => description).join('; ')}. That does not hold.`,
                remedy: checkRemedy(op.precheck, position.source),
              },
              { operationId: op.id, name: op.name },
            ),
        };
      }
    }

    for (const plan of op.run) {
      const wireCommand = await adapter.lower(plan, {});
      progress.inFlightMayHaveWritten = true;
      try {
        let reportedNoChange = false;
        let reportedChange = false;
        for await (const row of driver.execute<unknown>(wireCommand)) {
          if (reportsNoChangedDocuments(row)) reportedNoChange = true;
          else reportedChange = true;
        }
        if (reportedChange || !reportedNoChange) noteOperationChange(progress);
      } catch (error) {
        if (position.prismaContractSpace) throw error;
        const refusal = bypassValidationRefusal(op, plan, error, before);
        if (refusal !== undefined) return { executed: false, failure: refusal };
        const failure = rewriteFailure(op, plan, error, position);
        if (failure === undefined) throw error;
        noteOperationChange(progress);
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
  ): Promise<MongoMigrationRunnerResult | undefined> {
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
    const before = ranBefore(position);
    const example = `${one ? 'It has' : 'One of them has'} _id ${mongoshText(counted?.['documentId'])}.`;
    return precheckRefusal(
      `Operation ${op.id} stopped: ${documents} ${one ? 'document' : 'documents'} in collection ${collection} ${one ? 'holds' : 'hold'} value ${JSON.stringify(value)} ${place}, which is required`,
      before,
      {
        why: [
          `${example} Find them all with ${query} in mongosh.`,
          `To keep them, add a new member to the enum and rename ${named} to it instead of removing it, or change those documents to another value first.`,
          rerunText('Once the documents are fixed, run the command again', before),
        ].join(' '),
        cause: `${example} The query ${query} in mongosh finds them all. ${nextRunText(before)}`,
        remedy: [
          choice(
            `Find the documents with ${query} in mongosh, change them to another value, and run the command again`,
          ),
          ...(position.source === 'appMigration'
            ? [
                edit(
                  `If no database has finished this migration or a later one, you can instead keep the value under a new name: add a new member to the enum in the contract source, ${AFTER_A_LOOK_AT_THE_STOPPED}`,
                ),
                emitContract('After you added the new member to the enum'),
                planAgain(
                  `Once the contract with the new member is emitted, and if no database has finished this migration or a later one, plan a new migration in its place that renames ${named} to the new member instead of removing it`,
                ),
              ]
            : []),
        ],
      },
      {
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
      readonly migrationStart: number;
      readonly plan: readonly AnyMongoMigrationOperation[];
      readonly skips: boolean;
      readonly ownSteps: boolean;
      readonly migration: MigrationOfOperation;
    },
  ): Promise<MongoMigrationRunnerResult | undefined> {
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
        : [`That document ${joinedClauses(shownProblems.map(({ text }) => text))}.`]),
      `Find them all with ${query} in mongosh.`,
    ];
    const uncheckable = problems.length > 0 && problems.every((problem) => problem.uncheckable);
    const backfills =
      uncheckable || !hadValidator || source === 'extensionMigration'
        ? { sentences: [], steps: [], rowsWithoutValue: [] }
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
    const before = ranBefore(position);
    const change = hadValidator
      ? `change each to fit the new validator with an update command that sets bypassDocumentValidation: true, because the old validator may reject the new shape, such as ${bypassingUpdate(collection)}`
      : 'change each to fit the new validator with an update';
    const unnamed = quotedList(problems.flatMap(({ field }) => field ?? []));
    const remedy = uncheckable
      ? source === 'appMigration'
        ? [
            edit(
              `If no database has finished this migration or a later one, give ${unnamed} in collection ${collection} a name without "." that does not start with "$", in the contract source and in the documents, which ${query} finds in mongosh, ${AFTER_A_LOOK_AT_THE_STOPPED}`,
            ),
            emitContract(`After you gave ${unnamed} another name in the contract source`),
            planAgain(
              'Once the contract with the other field name is emitted, and if no database has finished this migration or a later one, plan a new migration in its place',
            ),
            edit(
              `If no database has finished the migration, you can instead keep the name of ${unnamed}: set checkDocuments to false on this op in its migration.ts, which leaves the documents that do not fit as they are, and MongoDB can then refuse updates to them`,
            ),
            runMigrationTs('After you set checkDocuments to false in migration.ts'),
            choice('Once the file with the changed checkDocuments has run, run the command again'),
          ]
        : [
            choice(
              `Ask the author of the extension for a release that stores ${unnamed} in collection ${collection} under a name without "." that does not start with "$". The query ${query} finds the documents in mongosh`,
            ),
          ]
      : [
          choice(
            `Find the documents with ${query} in mongosh, and ${change}. Then run the command again`,
          ),
          ...(source === 'appMigration'
            ? [
                ...backfills.steps,
                edit(
                  'If no database has finished the migration, you can instead change its migration.ts: change the documents with a dataTransform before this op, or set checkDocuments to false on this op, which leaves the documents that do not fit as they are, and MongoDB can then refuse updates to them',
                ),
                runMigrationTs(
                  'After you added the dataTransform or set checkDocuments in migration.ts',
                ),
                choice(
                  'Once the file with the dataTransform or the changed checkDocuments has run, run the command again',
                ),
              ]
            : []),
        ];
    const cause = [
      ...found.slice(0, -1),
      `The query ${query} in mongosh finds them all.`,
      ...(uncheckable
        ? [
            'A document that holds such a field can never fit the validator, so changing the documents does not help.',
          ]
        : []),
      ...(source === 'extensionMigration' ? [`${EXTENSION_MIGRATION_TEXT}.`] : []),
      'This op did not change the validator.',
      nextRunText(before),
    ].join(' ');
    const why = [
      ...found,
      ...advice,
      ...{
        appMigration: [
          "You can instead apply the validator over them: set checkDocuments to false on this operation in the migration's migration.ts; then run that migration.ts with node; then run the command again.",
        ],
        extensionMigration: [`${EXTENSION_MIGRATION_TEXT}.`],
        contract: [],
      }[source],
      'This operation did not change the validator.',
      rerunText(
        uncheckable
          ? 'Then run the command again'
          : 'Once the documents are fixed, run the command again',
        before,
      ),
    ].join(' ');
    return precheckRefusal(
      `Operation ${op.id} stopped: ${documents} ${one ? 'document' : 'documents'} in collection ${collection} ${one ? 'does' : 'do'} not fit the new validator`,
      before,
      { why, cause, remedy },
      {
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
  ): Promise<MongoMigrationRunnerResult | undefined> {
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
    return runnerFailure(
      'MIGRATION.POSTCHECK_FAILED',
      `Operation ${op.id} failed: after its update, ${documents} ${one ? 'document' : 'documents'} in collection ${command.collection} still ${one ? 'matches' : 'match'} its check`,
      {
        why: [
          `${one ? 'It has' : 'One of them has'} _id ${documentId}. Find them all with ${query} in mongosh.`,
          op.operationClass === 'data'
            ? source === 'appMigration'
              ? rerunText(
                  "Change the update in the migration's migration.ts so it changes them too; then run that migration.ts with node; then run the command again",
                  before,
                )
              : `${noMigrationTs(source)}${rerunText('Change them in mongosh so the check no longer finds them; then run the command again', before)}`
            : `The update this operation runs did not change them: another client may have written them during the apply, or the value it writes does not pass its own check. ${rerunText('Run the command again', before)} If they are still found, change them by hand.`,
        ].join(' '),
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

  private async optionsInPlace(collection: string): Promise<object> {
    const listed = await this.deps.inspectionExecutor.listCollections(new ListCollectionsCommand());
    const options: unknown = listed.find((info) => info['name'] === collection)?.['options'];
    return typeof options === 'object' && options !== null ? options : {};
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
      return (await this.sameCollation(copy)) ? await this.copyCounts(plan, copy) : undefined;
    } catch (error) {
      if (isInvariantError(error)) throw error;
      return undefined;
    }
  }

  /**
   * Whether the two collections of `copy` have the same collation. The copy's `$unionWith` stage
   * reads the source with the target's collation, and a count of the source with its own, so with
   * different collations the count can select other documents than the copy.
   */
  private async sameCollation(copy: UnionCopy): Promise<boolean> {
    const collections = await this.deps.inspectionExecutor.listCollections(
      new ListCollectionsCommand(),
    );
    return collationsMatch(
      collectionCollationIn(collections, copy.into),
      collectionCollationIn(collections, copy.source),
    );
  }

  /**
   * The counts that show afterwards whether `copy` finished, read before it runs: first the
   * target's, then the source's for each of its filters. `undefined` when a count or their sum is
   * not a number a JavaScript number holds exactly.
   */
  private async copyCounts(plan: MongoQueryPlan, copy: UnionCopy): Promise<CopyCounts | undefined> {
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

  /** The number of documents in `collection`, for a message: `undefined` when MongoDB does not let it be read. It comes from the collection's metadata, so it takes no longer for a large collection, but can be a little off after a crash; that a collection is empty is checked. */
  private async countDocuments(collection: string): Promise<number | undefined> {
    try {
      const row = await this.firstRow(
        rawAggregate(collection, [
          { $collStats: { count: {} } },
          { $group: { _id: null, documents: { $sum: '$count' } } },
        ]),
      );
      const documents = exactCount(row?.['documents']);
      if (documents !== 0) return documents;
      const first = await this.firstRow(rawAggregate(collection, [{ $limit: 1 }]));
      return first === undefined ? 0 : undefined;
    } catch (error) {
      if (!isMongoError(error)) throw error;
      return undefined;
    }
  }

  /** The name of the database that `collection` is in, or `undefined` when MongoDB does not let it be read. A database's name has no dot. */
  private async databaseOf(collection: string): Promise<string | undefined> {
    try {
      const row = await this.firstRow(rawAggregate(collection, [{ $collStats: {} }]));
      const namespace = row?.['ns'];
      return typeof namespace === 'string' ? namespace.split('.', 1)[0] : undefined;
    } catch (error) {
      if (!isMongoError(error)) throw error;
      return undefined;
    }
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
        ? (
            await this.inspectionMatches(
              check.filter,
              check.source,
              inspectionExecutor,
              filterEvaluator,
            ).catch((error: unknown) => {
              throw isUnsupportedCheck(error) ? rewritten(error, COMPARE_LISTED) : error;
            })
          ).length > 0
        : await this.documentsMatch(check, check.source, filterEvaluator);
      const passed = check.expect === 'exists' ? matchFound : !matchFound;
      if (!passed) return check;
    }
    return undefined;
  }

  /** The documents of the inspection that the filter matches. An index's collation is read as ADR 188 describes under "Checks". */
  private async inspectionMatches(
    filter: MongoFilterExpr,
    source: AnyMongoInspectionCommand,
    inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
    filterEvaluator: FilterEvaluator,
  ): Promise<readonly Record<string, unknown>[]> {
    const documents = await source.accept(inspectionExecutor);
    if (source.kind !== 'listIndexes') {
      return documents.filter((doc) => filterEvaluator.evaluate(filter, doc));
    }
    const matches: Record<string, unknown>[] = [];
    let collection: Promise<MongoCollation | undefined> | undefined;
    for (const index of documents) {
      const whenInherited = new IndexFilterEvaluator(index, true).evaluate(filter);
      const whenOwn = new IndexFilterEvaluator(index, false).evaluate(filter);
      // Listing the collections is expensive, so only an index whose match depends on it pays.
      if (whenInherited === whenOwn) {
        if (whenOwn) matches.push(index);
        continue;
      }
      collection ??= this.collectionCollation(source.collection, inspectionExecutor);
      const reported = index['collation'];
      const inherits = collationsMatch(
        isCollation(reported) ? reported : undefined,
        await collection,
      );
      if (inherits ? whenInherited : whenOwn) matches.push(index);
    }
    return matches;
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
  ): MongoMigrationRunnerResult | undefined {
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
}
