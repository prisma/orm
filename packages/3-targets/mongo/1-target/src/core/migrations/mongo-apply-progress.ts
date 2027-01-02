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
 * signature or of the database's policies has been sent and its outcome is not known. `recordWritten`
 * is true once a write of the ledger, the signature or the policies has succeeded. `copyCounts` holds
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
  recordWritten: boolean;
  copyCounts: CopyCounts | undefined;
  migrations: readonly PlannedMigration[];
  /** The position in `migrations` of the one that is running. */
  currentMigration: number;
  /** How many of `migrations`, from the first, the ledger and the signature record. No later run repeats them. */
  recordedMigrations: number;
  /** Set while the signature is being written: how many of `migrations` are recorded once that write succeeds. It stays set if the write throws, because the write may still have reached the database. */
  migrationsBeingSigned: number | undefined;
}

export function newApplyProgress(): ApplyProgress {
  return {
    operations: [],
    finished: 0,
    inFlight: false,
    inFlightMayHaveWritten: false,
    recordWriteUnresolved: false,
    recordWritten: false,
    copyCounts: undefined,
    migrations: [],
    currentMigration: 0,
    recordedMigrations: 0,
    migrationsBeingSigned: undefined,
  };
}

/** The index of the running migration's first operation. The next run repeats none before it. */
export function currentMigrationStart({
  operations,
  migrations,
  currentMigration,
}: Readonly<ApplyProgress>): number {
  return migrations[currentMigration]?.start ?? operations.length;
}

/** Which of `migrations`, as the subject of a sentence, and whether it is only one. A migration without a directory, as under `db update`, has no name. */
function namedMigrations(
  migrations: readonly PlannedMigration[],
): { readonly names: string; readonly one: boolean } | undefined {
  const names = migrations.map(({ edge }) => edge.dirName);
  if (names.length === 0 || names.includes('')) return undefined;
  return { names: quotedList(names), one: names.length === 1 };
}

/** The sentences that a stopped run adds to its error: which migrations are recorded, and which may or may not be. They name the migration at which the next run starts, unless that is unknown, because another command moved the signature or an error occurred while it was being written. */
export function recordedText(
  { migrations, recordedMigrations, migrationsBeingSigned }: Readonly<ApplyProgress>,
  signatureMovedByAnotherRun: boolean,
): string | undefined {
  const done = namedMigrations(migrations.slice(0, recordedMigrations));
  const doubtful = namedMigrations(
    migrations.slice(recordedMigrations, migrationsBeingSigned ?? recordedMigrations),
  );
  const next = migrations[recordedMigrations]?.edge.dirName;
  const sentences: string[] = [];
  if (done !== undefined) {
    const finished = `${done.one ? 'Migration' : 'Migrations'} ${done.names} finished and ${done.one ? 'is' : 'are'} recorded`;
    sentences.push(
      next === undefined || doubtful !== undefined || signatureMovedByAnotherRun
        ? `${finished}.`
        : `${finished}, so the next run starts at migration ${JSON.stringify(next)}.`,
    );
  }
  if (doubtful !== undefined) {
    const { names, one } = doubtful;
    sentences.push(
      `All operations of ${one ? 'migration' : 'migrations'} ${names} finished, but an error occurred while ${one ? 'it was' : 'they were'} being recorded, so ${one ? 'it' : 'they'} may be recorded or not.`,
    );
  }
  return sentences.length === 0 ? undefined : sentences.join(' ');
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
