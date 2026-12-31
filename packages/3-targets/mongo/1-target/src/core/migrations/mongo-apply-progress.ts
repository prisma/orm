import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { quotedList } from './mongo-plan-text';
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
  migrations: readonly PlannedMigration[];
  /** The position in `migrations` of the one that is running. */
  current: number;
  /** How many of `migrations`, from the first, the ledger and the signature record. No later run repeats them. */
  recorded: number;
}

export function newApplyProgress(): ApplyProgress {
  return {
    operations: [],
    finished: 0,
    inFlight: false,
    inFlightMayHaveWritten: false,
    recordWriteUnresolved: false,
    copyCounts: undefined,
    migrations: [],
    current: 0,
    recorded: 0,
  };
}

/** The index of the running migration's first operation. The next run repeats none before it. */
export function currentMigrationStart({ migrations, current }: Readonly<ApplyProgress>): number {
  return migrations[current]?.start ?? 0;
}

/** What a run that stopped says of the migrations it recorded, if there are any. Where the next run starts is left out while it isn't known: when another command moved the signature, or the write of a record got no answer. */
export function recordedText(
  { migrations, recorded, recordWriteUnresolved }: Readonly<ApplyProgress>,
  signatureMoved: boolean,
): string | undefined {
  const names = migrations.slice(0, recorded).map(({ edge }) => edge.dirName);
  if (names.length === 0 || names.includes('')) return undefined;
  const next = migrations[recorded]?.edge.dirName;
  const text = `${names.length === 1 ? 'Migration' : 'Migrations'} ${quotedList(names)} finished and ${names.length === 1 ? 'is' : 'are'} recorded`;
  return next === undefined || recordWriteUnresolved || signatureMoved
    ? `${text}.`
    : `${text}, so the next run starts at migration ${JSON.stringify(next)}.`;
}

/** The operations of the running migration that finished, and the one that was running when the apply stopped. */
export function operationsThatMayHaveRun(
  progress: Readonly<ApplyProgress>,
): readonly AnyMongoMigrationOperation[] {
  return progress.operations.slice(
    currentMigrationStart(progress),
    progress.finished + (progress.inFlight ? 1 : 0),
  );
}
