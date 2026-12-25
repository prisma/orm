import type {
  CollectionIdentity,
  FinishedOperation,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import { ifDefined } from '@internal/utils/defined';
import {
  type CopyTarget,
  copiesInto,
  copyTargetOfCommand,
  isDrop,
  isRepeatableMerge,
  removesDocumentsOf,
  sourcesOfCopy,
} from './mongo-copy-target';
import {
  collectionsNamedBy,
  collectionsReplacedSince,
  commandsOf,
  decidedByRecord,
  finishedOperationOf,
  type LiveCollection,
  namesReplacedBy,
  type OwnDatabase,
} from './mongo-finished-operations';
import { type FinishedRemovals, removalKey } from './mongo-pending-removals';

/** The operations of a migration, by their position in it, that an earlier run has finished. */
export interface FinishedPositions {
  /** All of them. */
  readonly finished: ReadonlySet<number>;
  /** Those that do not run again, whatever their checks say. */
  readonly skipped: ReadonlySet<number>;
}

/** Where a run goes on in a migration that an earlier one left unfinished, or why it can't. */
export type Resume =
  | ({ readonly kind: 'resume' } & FinishedPositions)
  /** A finished operation about which only the record decides is no longer in the migration, or not in its place. */
  | { readonly kind: 'operationGone'; readonly operation: FinishedOperation }
  /** An operation that has not run comes before a finished one that gave its collection's name to another collection. */
  | {
      readonly kind: 'operationInserted';
      readonly operation: FinishedOperation;
      readonly before: FinishedOperation;
    }
  /** Collections the finished operations left are gone or are other ones now. */
  | { readonly kind: 'collectionsReplaced'; readonly collections: readonly CollectionIdentity[] }
  | CopyBehind;

/** A copy has finished whose source may have got documents since, and a pending operation would remove them. */
export interface CopyBehind {
  readonly kind: 'copyBehind';
  readonly copy: FinishedOperation;
  readonly source: string;
  readonly target: CopyTarget;
  readonly removal: FinishedOperation;
  /** A finished operation that has changed what the copy made, and does not run again for documents copied later. */
  readonly leftOut?: FinishedOperation;
}

/** The migration as the record sees it, with the whole commands beside it. */
interface Migration {
  readonly operations: readonly FinishedOperation[];
  readonly commands: readonly (readonly unknown[])[];
  readonly database: OwnDatabase;
}

/** The positions of the finished operations in the migration. Those about which the record decides have to be there in the same order. */
function positionsOf(
  finished: readonly FinishedOperation[],
  { operations, database }: Migration,
): { readonly finished: ReadonlySet<number> } | { readonly gone: FinishedOperation } {
  const positions = new Set<number>();
  const others: FinishedOperation[] = [];
  let from = 0;
  for (const [index, operation] of finished.entries()) {
    if (!decidedByRecord(operation, finished.slice(index + 1), database)) {
      others.push(operation);
      continue;
    }
    const position = operations.findIndex(
      ({ hash }, candidate) => candidate >= from && hash === operation.hash,
    );
    if (position === -1) return { gone: operation };
    positions.add(position);
    from = position + 1;
  }
  for (const { hash } of others) {
    const position = operations.findIndex(
      (operation, candidate) => !positions.has(candidate) && operation.hash === hash,
    );
    if (position !== -1) positions.add(position);
  }
  return { finished: positions };
}

const at = (operations: readonly FinishedOperation[], positions: Iterable<number>) =>
  [...positions].sort((a, b) => a - b).flatMap((position) => operations[position] ?? []);

function insertedBefore(
  { operations, database }: Migration,
  finished: ReadonlySet<number>,
): Resume | undefined {
  for (const [position, operation] of operations.entries()) {
    if (finished.has(position)) continue;
    const names = new Set(collectionsNamedBy(operation, database));
    const before = operations.find(
      (each, later) =>
        later > position &&
        finished.has(later) &&
        namesReplacedBy(each, database).some((name) => names.has(name)),
    );
    if (before !== undefined) return { kind: 'operationInserted', operation, before };
  }
  return undefined;
}

/** The copy in the run's own database that the operation at `position` makes, if it makes one. */
function copyAt({ commands, database }: Migration, position: number) {
  for (const command of commands[position] ?? []) {
    const target = copyTargetOfCommand(command);
    if (target !== undefined) {
      return {
        target,
        sources: sourcesOfCopy(command),
        intoOwnDatabase: copiesInto(target, target.collection, database),
      };
    }
  }
  return undefined;
}

/** The operation after the last finished one, which may have been running when the earlier run stopped. */
const interruptedPosition = (finished: ReadonlySet<number>) => Math.max(-1, ...finished) + 1;

/**
 * Whether the copy at `position` can run again together with every finished operation after it. A `$out` into another collection makes its target anew, so the operations that worked on that target alone have to run again, and nothing else is touched. It can't when the operation that was interrupted may have removed some of the source's documents already: the target then holds the only copy of them. A drop leaves no such state, since it removes all or nothing.
 */
function canGoBackTo(
  migration: Migration,
  position: number,
  finished: ReadonlySet<number>,
): boolean {
  const copy = copyAt(migration, position);
  if (copy === undefined || copy.target.stage !== '$out' || !copy.intoOwnDatabase) return false;
  const { collection } = copy.target;
  if (copy.sources.includes(collection)) return false;
  const { operations, commands, database } = migration;
  const interrupted = commands[interruptedPosition(finished)] ?? [];
  const sourceMayBeIncomplete = interrupted.some(
    (command) =>
      !isDrop(command) &&
      copy.sources.some((source) => removesDocumentsOf(command, source, database)),
  );
  if (sourceMayBeIncomplete) return false;
  return at(
    operations,
    [...finished].filter((later) => later > position),
  ).every(
    (later) =>
      collectionsNamedBy(later, database).every((name) => name === collection) &&
      !namesReplacedBy(later, database).includes(collection),
  );
}

/** A finished copy that the record would skip while its source may have got documents since, which a pending operation then removes. When nothing is left there that the operation would remove, none can be lost. */
function copyWithLateDocuments(
  migration: Migration,
  positions: FinishedPositions,
  live: readonly LiveCollection[],
  removed: FinishedRemovals,
): { readonly position: number; readonly behind: CopyBehind } | undefined {
  const { operations, commands, database } = migration;
  const { finished, skipped } = positions;
  for (const position of [...skipped].sort((a, b) => a - b)) {
    const copy = operations[position];
    const made = copyAt(migration, position);
    if (copy === undefined || made === undefined || !copy.unchecked) continue;
    const replacedLater = new Set(
      at(
        operations,
        [...finished].filter((later) => later > position),
      ).flatMap((later) => namesReplacedBy(later, database)),
    );
    for (const source of made.sources) {
      if (replacedLater.has(source) || !live.some(({ name }) => name === source)) continue;
      const removal = operations.find(
        (_, pending) =>
          !finished.has(pending) &&
          !removed.has(removalKey(pending, source)) &&
          (commands[pending] ?? []).some((command) =>
            removesDocumentsOf(command, source, database),
          ),
      );
      if (removal === undefined) continue;
      return {
        position,
        behind: { kind: 'copyBehind', copy, source, target: made.target, removal },
      };
    }
  }
  return undefined;
}

function upTo({ finished, skipped }: FinishedPositions, position: number): FinishedPositions {
  return {
    finished: new Set([...finished].filter((each) => each < position)),
    skipped: new Set([...skipped].filter((each) => each < position)),
  };
}

function migrationOf(operations: readonly unknown[], database: OwnDatabase): Migration {
  return {
    operations: operations.map(finishedOperationOf),
    commands: operations.map(commandsOf),
    database,
  };
}

/**
 * Where a run goes on in the migration whose `operations` are those of its `ops.json`, by what the record says has finished and what the database holds. Nothing has changed yet when it finds that it can't. See ADR 190, "Which operations run again".
 */
export function resumeOf(
  { operations: recorded, collections }: UnfinishedMigration,
  operations: readonly unknown[],
  live: readonly LiveCollection[],
  database: OwnDatabase,
  removed: FinishedRemovals = new Set(),
): Resume {
  const migration = migrationOf(operations, database);
  const found = positionsOf(recorded, migration);
  if ('gone' in found) return { kind: 'operationGone', operation: found.gone };
  const { finished } = found;
  const inserted = insertedBefore(migration, finished);
  if (inserted !== undefined) return inserted;

  const next = migration.operations[interruptedPosition(finished)];
  const replaced = collectionsReplacedSince(collections, live, next, database);
  if (replaced.length > 0) return { kind: 'collectionsReplaced', collections: replaced };

  const skipped = new Set(
    [...finished].filter((position) => {
      const operation = migration.operations[position];
      const later = at(
        migration.operations,
        [...finished].filter((each) => each > position),
      );
      return operation !== undefined && decidedByRecord(operation, later, database);
    }),
  );
  let positions: FinishedPositions = { finished, skipped };
  for (;;) {
    const late = copyWithLateDocuments(migration, positions, live, removed);
    if (late === undefined) return { kind: 'resume', ...positions };
    const again = copyAgain(migration, positions, late.position);
    if (again === undefined) {
      return {
        ...late.behind,
        ...ifDefined('leftOut', leftOutBy(migration, positions, late.position)),
      };
    }
    positions = again;
  }
}

/** Where a run goes on when it makes the finished copy at `position` again, or `undefined` when it must not. */
function copyAgain(
  migration: Migration,
  positions: FinishedPositions,
  position: number,
): FinishedPositions | undefined {
  const command = migration.commands[position]?.find(
    (each) => copyTargetOfCommand(each) !== undefined,
  );
  if (
    migration.commands[position]?.length === 1 &&
    isRepeatableMerge(command) &&
    leftOutBy(migration, positions, position) === undefined
  ) {
    const { finished, skipped } = positions;
    return { finished, skipped: new Set([...skipped].filter((each) => each !== position)) };
  }
  return canGoBackTo(migration, position, positions.finished)
    ? upTo(positions, position)
    : undefined;
}

/** The first finished operation after the copy at `position` that worked on what it had made and does not run again. */
function leftOutBy(
  migration: Migration,
  { skipped }: FinishedPositions,
  position: number,
): FinishedOperation | undefined {
  const copy = copyAt(migration, position);
  if (copy === undefined || !copy.intoOwnDatabase) return undefined;
  return at(
    migration.operations,
    [...skipped].filter((later) => later > position),
  ).find((later) => collectionsNamedBy(later, migration.database).includes(copy.target.collection));
}

/** What to do with the finished operations after a copy that runs again because its check says so. */
export type AfterRepeatedCopy =
  | ({ readonly kind: 'resume' } & FinishedPositions)
  /** `operation` worked on what the copy had made, and would be left out for the documents copied now. */
  | { readonly kind: 'operationLeftOut'; readonly operation: FinishedOperation };

/**
 * A finished copy at `position` is about to run again. Finished operations with a check decide for themselves. One about which the record decides would be left out for the documents copied now. So those run again too when the copy makes its target anew and nothing else has happened since; otherwise the run has to stop.
 */
export function afterRepeatedCopy(
  operations: readonly unknown[],
  positions: FinishedPositions,
  position: number,
  database: OwnDatabase,
): AfterRepeatedCopy {
  const migration = migrationOf(operations, database);
  const leftOut = leftOutBy(migration, positions, position);
  if (leftOut === undefined) return { kind: 'resume', ...positions };
  return canGoBackTo(migration, position, positions.finished)
    ? { kind: 'resume', ...upTo(positions, position) }
    : { kind: 'operationLeftOut', operation: leftOut };
}
