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
}

/** An aggregate ending in `$out` or `$merge` that the runner sent. */
export interface SentCopy {
  readonly stage: '$out' | '$merge';
  /** The collection the aggregate runs on. For a move into a time-series collection this is its target, not where the moved documents come from. */
  readonly runsOn: string;
  /** The collection it writes into, with its database when the stage names one. */
  readonly into: string;
  /** Whether the server answered that it finished; `false` while no answer has come. */
  readonly confirmedFinished: boolean;
}

/**
 * How far an apply got. `finished` operations ran to their end; when `inFlight` is true, the next
 * one threw while it ran, so its commands may or may not have taken effect. `inFlightMayHaveWritten`
 * is false while that operation can have changed nothing: none of its commands has run, or the
 * server refused its first one. `recordWriteUnresolved` is true while a write of the space's
 * signature or of the database's policies has been sent and its outcome is not known. `copyCounts` holds,
 * by the index of the operation, the document counts read just before each move into a time-series
 * collection. A move has none when they could not show whether its copy finished: a read failed, a count is not exact, or the two
 * collections have different collations. The copy runs either way.
 * `sentCopy` is the last copy that the operation after the `finished` ones sent, and `undefined`
 * until it sends one.
 */
export interface ApplyProgress {
  operations: readonly AnyMongoMigrationOperation[];
  finished: number;
  inFlight: boolean;
  inFlightMayHaveWritten: boolean;
  recordWriteUnresolved: boolean;
  readonly copyCounts: Map<number, CopyCounts>;
  sentCopy: SentCopy | undefined;
}

/** The operations that finished, and the one that was running when the apply stopped. */
export function operationsThatMayHaveRun(
  progress: Readonly<ApplyProgress>,
): readonly AnyMongoMigrationOperation[] {
  return progress.operations.slice(0, progress.finished + (progress.inFlight ? 1 : 0));
}
