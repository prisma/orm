import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import type { NextAction } from '@internal/utils/structured-error';
import type { PlannedMigration } from './mongo-planned-migrations';

/**
 * The document counts the runner reads just before an `$out` copy that the planner prints: the
 * target's, and the number of source documents the copy's filters select. Writes to both
 * collections are stopped while the apply runs, so once the copy has finished the target holds
 * their sum.
 */
export interface CopyCounts {
  readonly target: number;
  readonly selected: number;
}

/**
 * How far an apply got. `finished` operations ran to their end; when `inFlight` is true, the next
 * one threw while it ran, so its commands may or may not have taken effect. `inFlightMayHaveWritten`
 * is false while that operation can have changed nothing: none of its commands has run, or the
 * server refused its first one. `recordWriteUnresolved` is true while a write of the space's
 * signature or of the database's policies has been sent and its outcome is not known. `copyCounts` holds
 * the counts read before the next operation, when it is a copy they are read for. It is
 * `undefined` for that copy when they cannot show whether it finished: a read failed, a count is
 * not exact, or the two collections have different collations. The copy runs either way.
 */
export interface ApplyProgress {
  operations: readonly AnyMongoMigrationOperation[];
  finished: number;
  inFlight: boolean;
  inFlightMayHaveWritten: boolean;
  recordWriteUnresolved: boolean;
  copyCounts: CopyCounts | undefined;
  /** Whether a command changed the database, its signature and ledger included. */
  changedDatabase: boolean;
  /** Whether a command of an operation changed the database. */
  operationsChangedDatabase: boolean;
  /** The contract the space's signature recorded when the run began, `null` for no signature, and `undefined` until the run has compared it with its plan. */
  startedAt: string | null | undefined;
  migrations: readonly PlannedMigration[];
  /** The position in `migrations` of the one being applied; their number once all are done. */
  current: number;
  /** How many operations of the current migration this run found done and skipped. */
  skipped: number;
  /** The migrations this run recorded in the ledger and the signature, which no later run repeats. */
  recorded: readonly PlannedMigration[];
  /** The migrations whose record was being written when the apply stopped: whether they are recorded is not known. */
  recording: readonly PlannedMigration[];
  /** Whether the run stopped with a refusal of an index, whose steps, from `mongo-index-steps.ts`, name every way out, each with its conditions. */
  refusalBringsEveryStep: boolean;
  /** Whether the next run may repeat steps of the operation whose index builds the run waits for: an error of reading the schema meanwhile has to say so. */
  waitMayRepeatSteps: boolean;
  /** What the run found out only while it recorded migrations after a stop: what another command changed, or an error of the record itself. The stop stays the failure, and this is added to it. */
  foundAfterStop:
    | {
        readonly of: 'signature' | 'policies' | 'record';
        readonly why: string;
        readonly nextActions?: readonly NextAction[];
      }
    | undefined;
}

export function newApplyProgress(): ApplyProgress {
  return {
    operations: [],
    finished: 0,
    inFlight: false,
    inFlightMayHaveWritten: false,
    recordWriteUnresolved: false,
    copyCounts: undefined,
    changedDatabase: false,
    operationsChangedDatabase: false,
    startedAt: undefined,
    migrations: [],
    current: 0,
    skipped: 0,
    recorded: [],
    recording: [],
    refusalBringsEveryStep: false,
    waitMayRepeatSteps: false,
    foundAfterStop: undefined,
  };
}

/** Notes that a command of an operation changed the database. */
export function noteOperationChange(progress: ApplyProgress): void {
  progress.changedDatabase = true;
  progress.operationsChangedDatabase = true;
}

/** The index of the current migration's first operation: the next run repeats none before it. */
export function currentMigrationStart(progress: Readonly<ApplyProgress>): number {
  return progress.migrations[progress.current]?.start ?? progress.operations.length;
}

/** The operations of the current migration that finished, and the one that was running when the apply stopped. */
export function operationsThatMayHaveRun(
  progress: Readonly<ApplyProgress>,
): readonly AnyMongoMigrationOperation[] {
  return progress.operations.slice(
    currentMigrationStart(progress),
    progress.finished + (progress.inFlight ? 1 : 0),
  );
}
