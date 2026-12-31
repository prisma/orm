import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';

/**
 * The document counts the runner reads just before an `$out` copy that the planner prints: the
 * target's, and the number of source documents the copy's filters select. Writes to both
 * collections are stopped while the apply runs, so once the copy has finished the target holds
 * their sum.
 */
export interface CopyCounts {
  readonly target: number;
  readonly selected: number;
  /** Whether the target is a time-series collection. A user can write the same form of copy for an ordinary one. */
  readonly targetIsTimeSeries: boolean;
}

/** An aggregate ending in `$out` or `$merge` that the runner sent. */
export interface SentCopy {
  readonly stage: '$out' | '$merge';
  /** The collection the aggregate runs on. For a move into a time-series collection this is its target, not where the moved documents come from. */
  readonly runsOn: string;
  /** The collection it writes into, with its database when the stage names one. */
  readonly into: string;
  /**
   * Whether its pipeline also reads the collection it writes into. An `$out` copy that does not read
   * it duplicates nothing when it is repeated. `ifSameDatabase` when the stage names a database and
   * the pipeline reads a collection of that name: the runner does not know the name of its own.
   */
  readonly readsTarget: 'yes' | 'no' | 'ifSameDatabase';
  /** What the server's answer shows: that the copy finished, or that it stopped after it may have written documents. `undefined` while no answer shows either. */
  readonly confirmedOutcome: 'finished' | 'stoppedPartway' | undefined;
}

/**
 * How far an apply got. `finished` operations ran to their end; when `inFlight` is true, the next
 * one threw while it ran, so its commands may or may not have taken effect. `inFlightMayHaveWritten`
 * is false while that operation can have changed nothing: none of its commands has run, or the
 * server refused its first one. `recordWriteUnresolved` is true while a write of the space's
 * signature or of the database's policies has been sent and its outcome is not known.
 * `signatureWritten` is true once the space's signature is known to be written: the next run then
 * starts after the migration.
 */
export interface ApplyProgress {
  operations: readonly AnyMongoMigrationOperation[];
  finished: number;
  inFlight: boolean;
  inFlightMayHaveWritten: boolean;
  recordWriteUnresolved: boolean;
  signatureWritten: boolean;
  /**
   * By operation index, the documents counted just before each move into a time-series collection.
   * A move has no entry when its counts could not show whether the copy finished: a read failed, a
   * count is not exact, or the two collections have different collations. The copy runs either way.
   */
  readonly copyCounts: Map<number, CopyCounts>;
  /**
   * The copy sent by the operation that is running, the one after the `finished` ones. `undefined`
   * until it sends one, and again when the server's answer shows that the copy wrote nothing.
   */
  sentCopy: SentCopy | undefined;
}

/** The operations that finished, and the one that was running when the apply stopped. */
export function operationsThatMayHaveRun(
  progress: Readonly<ApplyProgress>,
): readonly AnyMongoMigrationOperation[] {
  return progress.operations.slice(0, progress.finished + (progress.inFlight ? 1 : 0));
}
