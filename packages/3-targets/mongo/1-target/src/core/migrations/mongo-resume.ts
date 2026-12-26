import type {
  CollectionIdentity,
  FinishedOperation,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import {
  type AnyMongoMigrationOperation,
  isMongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import { ifDefined } from '@internal/utils/defined';
import {
  type CopyTarget,
  changesStructure,
  copiesInto,
  copyTargetOfCommand,
  keepsIdAndSourceWins,
  selectionOf,
  sourcesOfCopy,
  writesDocumentsOf,
} from './mongo-copy-target';
import {
  collectionsNamedBy,
  collectionsReplacedSince,
  decidedByRecord,
  finishedOperationOf,
  type LiveCollection,
  namesReplacedBy,
  type OwnDatabase,
} from './mongo-finished-operations';
import {
  changesSelection,
  changesValues,
  commandsRunBy,
  isOnlyDropped,
  type RemovalQuestions,
  type RemovalToCome,
  removalToCome,
} from './mongo-pending-removals';

/** The operations of a migration, by their position in it, that an earlier run has finished. */
export interface FinishedPositions {
  /** All of them. */
  readonly finished: ReadonlySet<number>;
  /** Those that do not run again, whatever their checks say. */
  readonly skipped: ReadonlySet<number>;
  /** The copies that run again, whatever their checks say. */
  readonly repeated: ReadonlySet<number>;
}

/** A finished copy that runs again, because `removal` would still remove documents of `source`. */
export interface RepeatedCopy {
  readonly copy: FinishedOperation;
  readonly source: string;
  readonly target: string;
  readonly removal: RemovalToCome;
}

/** A collection that is missing, but that a finished copy can make again from `source`, which is still there. */
export interface DroppedCopy {
  readonly name: string;
  readonly copy: FinishedOperation;
  readonly source: string;
}

/** Where a run goes on in a migration that an earlier one left unfinished, or why it can't. */
export type Resume =
  | ({ readonly kind: 'resume'; readonly copies: readonly RepeatedCopy[] } & FinishedPositions)
  /** A finished operation about which only the record decides is no longer in the migration, or not in its place. */
  | { readonly kind: 'operationGone'; readonly operation: FinishedOperation }
  /** An operation that has not run comes before a finished one that gave its collection's name to another collection. */
  | {
      readonly kind: 'operationInserted';
      readonly operation: FinishedOperation;
      readonly before: FinishedOperation;
    }
  /** Collections the finished operations left are gone or are other ones now. */
  | {
      readonly kind: 'collectionsReplaced';
      readonly collections: readonly CollectionIdentity[];
      /** Those of them whose names the database has, as other collections. */
      readonly present: readonly string[];
      readonly droppedCopies: readonly DroppedCopy[];
      /** Whether somebody may have restored the whole database: it has none of the recorded collections any more, under any name, but others of their names. */
      readonly mayBeRestored: boolean;
    }
  | CopyBehind
  | CopyLeftUndone;

/** A copy has finished whose source may have got documents since, and an operation of this run would remove them. */
export interface CopyBehind {
  readonly kind: 'copyBehind';
  readonly copy: FinishedOperation;
  readonly source: string;
  /** Where the copy went, and the name that collection has now; `undefined` when a later operation dropped it. */
  readonly target: CopyTarget;
  readonly heldBy: string | undefined;
  /** The finished operations that have changed the copied documents since. */
  readonly changedBy: readonly FinishedOperation[];
  readonly sourceChangedBy: readonly FinishedOperation[];
  readonly removal: RemovalToCome;
  /** The other finished copies of the same source, which the removal would leave behind in the same way. */
  readonly otherCopies: readonly HeldCopy[];
  /** The operations of the migration that stopped that change values in the source and have not finished: the earlier run may have changed them in a part of the documents. */
  readonly mayBeHalfMade: readonly FinishedOperation[];
  /** Set when the removal belongs to a later migration than the one that stopped, about which the record says nothing. `shown` tells whether the checks of what the user would make by hand show it, so that the run doesn't make it again. */
  readonly inLaterMigration?: { readonly shown: boolean };
  /** The operations that the user makes by hand and whose checks can't show it, so that the record has to say it. */
  readonly toRecord: readonly OperationToRecord[];
}

/** An operation made by hand, and its place among the finished ones of the record, once those before it are in. */
export interface OperationToRecord {
  readonly operation: FinishedOperation;
  readonly place: number;
  /** Whether it is the removal itself, and not an operation that has to be made before it. */
  readonly isRemoval: boolean;
}

/** A finished copy, the name the collection it went into has now, and the finished operations that have changed the copied documents since, in the copy and in its source. */
export interface HeldCopy {
  readonly copy: FinishedOperation;
  readonly heldBy: string | undefined;
  readonly changedBy: readonly FinishedOperation[];
  readonly sourceChangedBy: readonly FinishedOperation[];
}

/** A finished `$merge` whose check finds documents left to copy, but that must not run again. */
export interface CopyLeftUndone {
  readonly kind: 'copyLeftUndone';
  readonly copy: FinishedOperation;
  readonly sources: readonly string[];
  readonly heldBy: string | undefined;
  readonly changedBy: readonly FinishedOperation[];
  readonly sourceChangedBy: readonly FinishedOperation[];
}

/** The migration that stopped, as the record sees it, with the whole commands beside it. */
interface Migration {
  readonly operations: readonly FinishedOperation[];
  readonly commands: readonly (readonly unknown[])[];
  readonly database: OwnDatabase;
}

/** The positions of the finished operations in the migration, each with its place in the record; `ordered` holds only those about which the record decides, whose places are in the order of the migration. Those about which the record decides have to be there in the same order. */
function positionsOf(
  finished: readonly FinishedOperation[],
  { operations, database }: Migration,
):
  | { readonly places: ReadonlyMap<number, number>; readonly ordered: ReadonlyMap<number, number> }
  | { readonly gone: FinishedOperation } {
  const positions = new Map<number, number>();
  const others: [number, FinishedOperation][] = [];
  let from = 0;
  for (const [index, operation] of finished.entries()) {
    if (!decidedByRecord(operation, finished.slice(index + 1), database)) {
      others.push([index, operation]);
      continue;
    }
    const position = operations.findIndex(
      ({ hash }, candidate) => candidate >= from && hash === operation.hash,
    );
    if (position === -1) return { gone: operation };
    positions.set(position, index);
    from = position + 1;
  }
  const ordered = new Map(positions);
  for (const [index, { hash }] of others) {
    const position = operations.findIndex(
      (operation, candidate) => !positions.has(candidate) && operation.hash === hash,
    );
    if (position !== -1) positions.set(position, index);
  }
  return { places: positions, ordered };
}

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

interface Copy {
  readonly position: number;
  readonly command: unknown;
  readonly target: CopyTarget;
  /** The collections it reads, but for its own target. */
  readonly sources: readonly string[];
}

function copiesAt({ commands, database }: Migration, position: number): readonly Copy[] {
  return (commands[position] ?? []).flatMap((command) => {
    const target = copyTargetOfCommand(command);
    if (target === undefined) return [];
    const sources = sourcesOfCopy(command).filter(
      (source) => !copiesInto(target, source, database),
    );
    return [{ position, command, target, sources }];
  });
}

const after = (finished: ReadonlySet<number>, position: number) =>
  [...finished].filter((later) => later > position).sort((a, b) => a - b);

/** The name that the collection a copy went into has now, after the finished operations since, or `undefined` when one of them dropped it. */
function heldBy(migration: Migration, finished: ReadonlySet<number>, copy: Copy) {
  const { commands, database } = migration;
  if (!copiesInto(copy.target, copy.target.collection, database)) {
    return `${copy.target.database}.${copy.target.collection}`;
  }
  let name: string | undefined = copy.target.collection;
  for (const command of after(finished, copy.position).flatMap((each) => commands[each] ?? [])) {
    if (name === undefined) return undefined;
    const { kind, collection, to } = named(command);
    if (kind === 'renameCollection' && collection === name) name = to;
    else if (kind === 'dropCollection' && collection === name) name = undefined;
  }
  return name;
}

function named(command: unknown): { kind?: unknown; collection?: string; to?: string } {
  const text = (field: string) => {
    const value: unknown =
      typeof command === 'object' && command !== null ? Reflect.get(command, field) : undefined;
    return typeof value === 'string' ? value : undefined;
  };
  return {
    kind: text('kind'),
    ...ifDefined('collection', text('collection')),
    ...ifDefined('to', text('to')),
  };
}

/** The finished operations after a copy that have changed values in its source: what the copy has in their place is older on purpose. */
function sourceChangedSince(
  { commands, database }: Migration,
  finished: ReadonlySet<number>,
  position: number,
  sources: readonly string[],
): readonly number[] {
  return after(finished, position).filter((later) =>
    (commands[later] ?? []).some(
      (command) =>
        changesValues(command) &&
        sources.some((source) => writesDocumentsOf(command, source, database)),
    ),
  );
}

/** The finished operations after a copy that have changed the documents of the collection it went into, under whatever name that had, other than by copying more into it. */
function changedSince(
  { commands, database }: Migration,
  finished: ReadonlySet<number>,
  { position, target }: Copy,
): readonly number[] {
  let name: string | undefined = target.collection;
  return after(finished, position).filter((later) => {
    let changed = false;
    for (const command of commands[later] ?? []) {
      if (name === undefined) break;
      if (
        copyTargetOfCommand(command) === undefined &&
        writesDocumentsOf(command, name, database)
      ) {
        changed = true;
      }
      const { kind, collection, to } = named(command);
      if (kind === 'renameCollection' && collection === name) name = to;
    }
    return changed;
  });
}

/**
 * Whether a finished `$merge` may be made again: it keeps each document's `_id` and lets the source's values win, it writes into the very collection it wrote into before, and no finished operation has changed that collection's documents since, or copied them on into another collection. A later copy into it is no obstacle when it is made again too, after this one: `repeated` holds those that are. That adds what is missing or newer, and doubles nothing.
 */
function mayRunAgain(
  migration: Migration,
  finished: ReadonlySet<number>,
  repeated: ReadonlySet<number>,
  copy: Copy,
  sameCollection: (name: string) => boolean,
): boolean {
  const { operations, commands, database } = migration;
  const { collection } = copy.target;
  if (
    commands[copy.position]?.length !== 1 ||
    !keepsIdAndSourceWins(copy.command) ||
    !copiesInto(copy.target, collection, database) ||
    !sameCollection(collection)
  ) {
    return false;
  }
  return after(finished, copy.position).every((later) => {
    const operation = operations[later];
    if (operation === undefined || namesReplacedBy(operation, database).includes(collection)) {
      return false;
    }
    return (commands[later] ?? []).every(
      (command) =>
        (copyTargetOfCommand(command) === undefined ||
          !sourcesOfCopy(command).includes(collection)) &&
        (!writesDocumentsOf(command, collection, database) || repeated.has(later)),
    );
  });
}

/** Whether a finished operation after the copy may have changed which documents of `source` its filter selects. Made again, the copy would then miss some that it took before. */
function selectsOthersNow(
  { commands, database }: Migration,
  finished: ReadonlySet<number>,
  { position, command }: Copy,
  source: string,
): boolean {
  const { filter } = selectionOf(command, source);
  return (
    filter !== undefined &&
    after(finished, position)
      .flatMap((later) => commands[later] ?? [])
      .some((each) => writesDocumentsOf(each, source, database) && changesSelection(each, filter))
  );
}

const madeByHand = ({ index, kind, before }: RemovalToCome) => [
  ...before,
  ...(kind === 'update' ? [index] : []),
];

function shownByChecks({ operations }: ResumedPlan, removal: RemovalToCome): boolean {
  return madeByHand(removal).every((index) => {
    const operation = operations[index];
    return (
      operation === undefined || !isMongoDmlOperation(operation) || operation.postcheck.length > 0
    );
  });
}

/** The place in the record behind every operation before `position` whose order counts. The others may have moved in the migration since. */
function placeOf(position: number, ordered: ReadonlyMap<number, number>): number {
  const earlier = [...ordered].flatMap(([each, place]) => (each < position ? [place] : []));
  return Math.max(-1, ...earlier) + 1;
}

function operationsToRecord(
  { operations }: Migration,
  ordered: ReadonlyMap<number, number>,
  removal: RemovalToCome,
): readonly OperationToRecord[] {
  return madeByHand(removal)
    .flatMap((position) => {
      const operation = operations[position];
      const shown = operation !== undefined && !operation.unchecked && isData(operation);
      return operation === undefined || shown ? [] : [{ position, operation }];
    })
    .map(({ position, operation }, added) => {
      return {
        operation,
        place: placeOf(position, ordered) + added,
        isRemoval: position === removal.index,
      };
    });
}

/** The operation at `position` of the migration that the record is about, as one the user has made by hand; `undefined` when the record and the migration don't fit. */
export function madeByHandAt(
  { operations: recorded }: UnfinishedMigration,
  stored: readonly unknown[],
  position: number,
  database: OwnDatabase,
): OperationToRecord | undefined {
  const operations = stored.map(finishedOperationOf);
  const operation = operations[position];
  const found = positionsOf(recorded, { operations, commands: [], database });
  if ('gone' in found || operation === undefined || found.places.has(position)) return undefined;
  return { operation, place: placeOf(position, found.ordered), isRemoval: false };
}

/** Whether the operation reads or writes documents, and changes no collection, index or validator. */
const isData = ({ commands }: FinishedOperation) =>
  commands.every(({ kind }) => !changesStructure(kind));

/** The finished copy that made the missing collection `name`, when nothing else that the record decides about has worked on it, and its sources are the ones it read, with every document they had. */
function droppedCopyOf(
  migration: Migration,
  finished: ReadonlySet<number>,
  skipped: ReadonlySet<number>,
  name: string,
  isWhole: (source: string) => boolean,
): DroppedCopy | undefined {
  const { operations, commands, database } = migration;
  const named = [...skipped].filter((position) => {
    const operation = operations[position];
    return operation !== undefined && collectionsNamedBy(operation, database).includes(name);
  });
  const [position, ...others] = named;
  if (position === undefined || others.length > 0) return undefined;
  const operation = operations[position];
  const [copy] = copiesAt(migration, position);
  const [source] = copy?.sources ?? [];
  if (operation === undefined || copy === undefined || source === undefined) return undefined;
  const writtenSince = after(finished, position)
    .flatMap((later) => commands[later] ?? [])
    .some((command) => copy.sources.some((each) => writesDocumentsOf(command, each, database)));
  return copiesInto(copy.target, name, database) && !writtenSince && copy.sources.every(isWhole)
    ? { name, copy: operation, source }
    : undefined;
}

/** What a run asks the database about, to decide where it goes on. */
export interface ResumeQuestions extends RemovalQuestions {
  readonly live: readonly LiveCollection[];
}

/** The plan of the run: its operations, of which the first `length` are those of the migration that stopped. `stored` has these as `ops.json` holds them. */
export interface ResumedPlan {
  readonly operations: readonly AnyMongoMigrationOperation[];
  readonly length: number;
  readonly stored: readonly unknown[];
}

/**
 * Where a run goes on in the migration that an earlier one left unfinished, by what the record says has finished and what the database holds. Nothing has changed yet when it finds that it can't. See ADR 190, "Which operations run again".
 */
export async function resumeOf(
  { operations: recorded, collections }: UnfinishedMigration,
  plan: ResumedPlan,
  questions: ResumeQuestions,
): Promise<Resume> {
  const { live, database } = questions;
  const migration: Migration = {
    operations: plan.stored.slice(0, plan.length).map(finishedOperationOf),
    commands: plan.operations.slice(0, plan.length).map(commandsRunBy),
    database,
  };
  const { operations } = migration;
  const found = positionsOf(recorded, migration);
  if ('gone' in found) return { kind: 'operationGone', operation: found.gone };
  const finished: ReadonlySet<number> = new Set(found.places.keys());
  const inserted = insertedBefore(migration, finished);
  if (inserted !== undefined) return inserted;

  const skipped = new Set(
    [...finished].filter((position) => {
      const operation = operations[position];
      const later = after(finished, position).flatMap((each) => operations[each] ?? []);
      return operation !== undefined && decidedByRecord(operation, later, database);
    }),
  );
  // Usually one operation. When the user has recorded one they made by hand, those before it have not finished.
  const firstOpen = operations.findIndex((_, position) => !finished.has(position));
  const interrupted = [firstOpen, Math.max(-1, ...finished) + 1].flatMap(
    (position) => operations[position] ?? [],
  );
  const replaced = collectionsReplacedSince(
    collections,
    recorded,
    live,
    interrupted,
    database,
  ).filter(
    ({ name }) =>
      live.some((each) => each.name === name) || !isOnlyDropped(plan.operations, skipped, name),
  );
  if (replaced.length > 0) {
    const present = replaced
      .map(({ name }) => name)
      .filter((name) => live.some((each) => each.name === name));
    const same = ({ name, uuid }: CollectionIdentity) =>
      live.some((each) => each.name === name && each.uuid === uuid);
    return {
      kind: 'collectionsReplaced',
      collections: replaced,
      present,
      droppedCopies: replaced.flatMap(({ name }) =>
        present.includes(name)
          ? []
          : (droppedCopyOf(migration, finished, skipped, name, (source) =>
              collections.some((each) => each.name === source && same(each)),
            ) ?? []),
      ),
      mayBeRestored:
        collections.some(
          ({ name, uuid }) =>
            uuid !== null && live.some((each) => each.name === name && each.uuid !== uuid),
        ) && !collections.some(({ uuid }) => live.some((each) => each.uuid === uuid)),
    };
  }

  const sameCollection = (name: string) =>
    live.find((each) => each.name === name)?.uuid ===
    (collections.find((each) => each.name === name)?.uuid ?? undefined);

  const at = (positions: readonly number[]) => positions.flatMap((each) => operations[each] ?? []);
  /** What an earlier run has finished, and the operation at which it may have stopped. */
  const begun = firstOpen === -1 ? finished : new Set([...finished, firstOpen]);
  const replacedAfter = (position: number) =>
    new Set(at(after(finished, position)).flatMap((later) => namesReplacedBy(later, database)));
  const heldCopiesOf = (source: string): readonly HeldCopy[] =>
    [...finished]
      .sort((a, b) => a - b)
      .filter((position) => !replacedAfter(position).has(source))
      .flatMap((position) =>
        copiesAt(migration, position)
          .filter(({ sources }) => sources.includes(source))
          .flatMap((copy) =>
            at([position]).map((operation) => ({
              copy: operation,
              heldBy: heldBy(migration, finished, copy),
              changedBy: at(changedSince(migration, finished, copy)),
              sourceChangedBy: at(sourceChangedSince(migration, finished, position, [source])),
            })),
          ),
      );
  const repeated = new Set<number>();
  const copies: RepeatedCopy[] = [];
  /** Reported only when the migration that stopped has no such removal itself, since that one has to finish first. */
  let inLater: CopyBehind | undefined;
  // From the last to the first, because whether a copy may be made again depends on the later ones.
  for (const position of [...finished].sort((a, b) => b - a)) {
    const operation = operations[position];
    if (operation === undefined) continue;
    const replacedSince = replacedAfter(position);
    for (const copy of copiesAt(migration, position)) {
      const others = copy.sources.filter((source) =>
        selectsOthersNow(migration, finished, copy, source),
      );
      let mayRepeat =
        others.length === 0 &&
        sourceChangedSince(migration, begun, position, copy.sources).length === 0 &&
        mayRunAgain(migration, finished, repeated, copy, sameCollection);
      const holder = heldBy(migration, finished, copy);
      const changedBy = at(changedSince(migration, finished, copy));
      for (const source of copy.sources) {
        if (replacedSince.has(source)) continue;
        const { removal, openUpdates } = await removalToCome(
          plan.operations,
          { finished, skipped },
          {
            position,
            source,
            selection: others.includes(source) ? {} : selectionOf(copy.command, source),
          },
          questions,
        );
        const mayHaveBegun = openUpdates.filter((index) => index < plan.length);
        if (mayHaveBegun.length > 0) mayRepeat = false;
        if (removal === undefined) continue;
        if (mayRepeat) {
          repeated.add(position);
          copies.push({ copy: operation, source, target: copy.target.collection, removal });
          continue;
        }
        const behind: CopyBehind = {
          kind: 'copyBehind',
          copy: operation,
          source,
          target: copy.target,
          heldBy: holder,
          changedBy,
          sourceChangedBy: at([
            ...sourceChangedSince(migration, finished, position, [source]),
            ...removal.alreadyMade,
          ]),
          removal,
          mayBeHalfMade: at([
            ...new Set([
              ...mayHaveBegun,
              ...sourceChangedSince(migration, begun, position, [source]).filter(
                (each) => !finished.has(each),
              ),
            ]),
          ]),
          otherCopies: heldCopiesOf(source)
            .filter((each) => each.copy !== operation)
            .map((each) => ({
              ...each,
              sourceChangedBy: [...each.sourceChangedBy, ...at(removal.alreadyMade)],
            })),
          ...(removal.index < plan.length
            ? {}
            : { inLaterMigration: { shown: shownByChecks(plan, removal) } }),
          toRecord: operationsToRecord(migration, found.ordered, removal),
        };
        if (behind.inLaterMigration === undefined) return behind;
        inLater ??= behind;
      }
      if (!skipped.has(position) && !mayRepeat && !(await questions.checkHolds(position))) {
        return {
          kind: 'copyLeftUndone',
          copy: operation,
          sources: copy.sources,
          heldBy: holder,
          changedBy,
          sourceChangedBy: at(sourceChangedSince(migration, finished, position, copy.sources)),
        };
      }
    }
  }
  if (inLater !== undefined) return inLater;
  return {
    kind: 'resume',
    copies,
    finished,
    skipped: new Set([...skipped].filter((position) => !repeated.has(position))),
    repeated,
  };
}
