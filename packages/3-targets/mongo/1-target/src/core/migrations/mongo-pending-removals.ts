import { fieldRewriteOf } from '@internal/family-mongo/control';
import {
  type AnyMongoMigrationOperation,
  DropCollectionCommand,
  isMongoDmlOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type AnyMongoCommand,
  DeleteManyCommand,
  DeleteOneCommand,
  FindOneAndDeleteCommand,
  FindOneAndUpdateCommand,
  MongoLimitStage,
  MongoMatchStage,
  RawAggregateCommand,
  RawDeleteManyCommand,
  RawDeleteOneCommand,
  RawFindOneAndDeleteCommand,
  RawFindOneAndUpdateCommand,
  RawUpdateManyCommand,
  RawUpdateOneCommand,
  UpdateManyCommand,
  UpdateOneCommand,
} from '@internal/mongo-query-ast/execution';
import { ifDefined } from '@internal/utils/defined';
import { documentsMissingOrNull } from './migration-factories';
import {
  copyTargetOfCommand,
  endsCollection,
  type Selection,
  sourcesOfCopy,
  writesDocumentsOf,
} from './mongo-copy-target';

type RawUpdate = RawUpdateManyCommand | RawUpdateOneCommand | RawFindOneAndUpdateCommand;
type TypedUpdate = UpdateManyCommand | UpdateOneCommand | FindOneAndUpdateCommand;

/** An operation of the run that would still remove documents of a copied collection, or values in them. */
export interface RemovalToCome {
  /** Its index in the plan of the run. */
  readonly index: number;
  readonly kind: 'drop' | 'replace' | 'delete' | 'update';
  /** Whether an operation of the run other than its drop still names the collection, so that it has to stay. */
  readonly keepsCollection: boolean;
  /** The operations that this run executes before it and that have to be made by hand before the removal is: those that copy documents of the collection, those that make what these copy into, and those that change the collection. */
  readonly before: readonly number[];
  /** The names that a rename still to come gives the collection before one of these, and by which they call it. */
  readonly laterNames: readonly string[];
  /** The operations before it that have not finished, but whose checks show that somebody has made their change of the collection's values. */
  readonly alreadyMade: readonly number[];
}

/** What the run would still do to the source of a finished copy. */
export interface SourceToCome {
  readonly removal: RemovalToCome | undefined;
  /** The updates that change values in it, up to the removal, that have not finished. An earlier run may have begun one: MongoDB keeps what an update has changed before it stops at a document. */
  readonly openUpdates: readonly number[];
}

/** What asks the database about a removal. */
export interface RemovalQuestions {
  readonly database: string | undefined;
  /** Runs a read, and says whether it returned a document. */
  readonly finds: (command: AnyMongoCommand) => Promise<boolean>;
  /** Whether the operation at `index` of the plan has a check, and it holds. */
  readonly checkHolds: (index: number) => Promise<boolean>;
}

export function commandsRunBy(operation: AnyMongoMigrationOperation): readonly unknown[] {
  return isMongoDmlOperation(operation)
    ? operation.run.map(({ command }) => command)
    : operation.execute.map(({ command }) => command);
}

type Delete =
  | RawDeleteManyCommand
  | RawDeleteOneCommand
  | RawFindOneAndDeleteCommand
  | DeleteManyCommand
  | DeleteOneCommand
  | FindOneAndDeleteCommand;

const isDelete = (command: unknown): command is Delete =>
  command instanceof RawDeleteManyCommand ||
  command instanceof RawDeleteOneCommand ||
  command instanceof RawFindOneAndDeleteCommand ||
  command instanceof DeleteManyCommand ||
  command instanceof DeleteOneCommand ||
  command instanceof FindOneAndDeleteCommand;

/** The collection that `command`, when it is a delete, deletes documents from. */
export function deletesFrom(command: unknown): string | undefined {
  return isDelete(command) ? command.collection : undefined;
}

const isRawUpdate = (command: unknown): command is RawUpdate =>
  command instanceof RawUpdateManyCommand ||
  command instanceof RawUpdateOneCommand ||
  command instanceof RawFindOneAndUpdateCommand;

const isTypedUpdate = (command: unknown): command is TypedUpdate =>
  command instanceof UpdateManyCommand ||
  command instanceof UpdateOneCommand ||
  command instanceof FindOneAndUpdateCommand;

/** A finished copy, and the documents of one of its sources that it selects. */
export interface CopiedSource {
  /** The position of the copy in the plan. */
  readonly position: number;
  readonly source: string;
  readonly selection: Selection;
}

type Collation = RawAggregateCommand['collation'];

/** A read that finds a document in `source` that all of `filters` select. */
function findMatching(
  source: string,
  filters: readonly Record<string, unknown>[],
  collation: Collation,
): AnyMongoCommand {
  const [first, ...more] = filters;
  const match =
    first === undefined ? [] : [{ $match: more.length === 0 ? first : { $and: filters } }];
  return new RawAggregateCommand(source, [...match, { $limit: 1 }], {
    ...ifDefined('collation', collation),
  });
}

/** A read that finds a document that the copy selects and that `command` would drop, delete or change. */
function findAffected(command: unknown, { source, selection }: CopiedSource): AnyMongoCommand {
  const selected = selection.filter === undefined ? [] : [selection.filter];
  if (
    command instanceof RawDeleteManyCommand ||
    command instanceof RawDeleteOneCommand ||
    command instanceof RawFindOneAndDeleteCommand ||
    isRawUpdate(command)
  ) {
    const collation = command instanceof RawDeleteManyCommand ? command.collation : undefined;
    const sameCollation = JSON.stringify(collation) === JSON.stringify(selection.collation);
    return findMatching(
      source,
      sameCollation ? [...selected, command.filter] : [command.filter],
      collation,
    );
  }
  if (
    command instanceof DeleteManyCommand ||
    command instanceof DeleteOneCommand ||
    command instanceof FindOneAndDeleteCommand ||
    isTypedUpdate(command)
  ) {
    return new AggregateCommand(source, [
      new MongoMatchStage(command.filter),
      new MongoLimitStage(1),
    ]);
  }
  return findMatching(source, selected, selection.collation);
}

/** Update operators that leave every value a document has. */
const KEEPS_VALUES: ReadonlySet<string> = new Set(['$setOnInsert', '$addToSet']);
const SETS_FIELDS: ReadonlySet<string> = new Set(['$set', '$addFields']);

/** The fields that an operator of an update names. */
function fieldsNamedBy(argument: unknown): readonly string[] {
  if (typeof argument === 'string') return [argument];
  return Array.isArray(argument) ? argument.map(String) : Object.keys(Object(argument));
}

/** The operators of a raw update with their arguments, or `undefined` for a pipeline whose stages do more than set and remove fields. */
function operatorsOf(update: RawUpdate['update']): readonly [string, unknown][] | undefined {
  const stages: readonly Record<string, unknown>[] = Array.isArray(update) ? update : [update];
  const operators = stages.flatMap((stage) => Object.entries(stage));
  return Array.isArray(update) &&
    operators.some(([operator]) => !SETS_FIELDS.has(operator) && operator !== '$unset')
    ? undefined
    : operators;
}

/** The fields whose values a raw update may remove or overwrite, or `undefined` when that can't be read from it. A `$rename` keeps the value it moves, but overwrites one under the new name. */
function fieldsChangedBy(update: RawUpdate['update']): readonly string[] | undefined {
  return operatorsOf(update)?.flatMap(([operator, argument]) => {
    if (KEEPS_VALUES.has(operator)) return [];
    return operator === '$rename'
      ? Object.values(Object(argument)).map(String)
      : fieldsNamedBy(argument);
  });
}

/** The fields a filter compares, or `undefined` when it does more than compare fields. */
function fieldsComparedBy(filter: Record<string, unknown>): readonly string[] | undefined {
  const fields: string[] = [];
  for (const [name, value] of Object.entries(filter)) {
    if (!name.startsWith('$')) {
      fields.push(name);
      continue;
    }
    if (!Array.isArray(value)) return undefined;
    for (const each of value) {
      const compared = fieldsComparedBy(Object(each));
      if (compared === undefined) return undefined;
      fields.push(...compared);
    }
  }
  return fields;
}

const overlap = (one: string, other: string) =>
  one === other || one.startsWith(`${other}.`) || other.startsWith(`${one}.`);

/** Whether `command`, which has run after a copy, may have changed which documents of the source the copy's `filter` selects, as an update that marks the copied ones does. A delete changes none of those it leaves. */
export function changesSelection(command: unknown, filter: Record<string, unknown>): boolean {
  if (isDelete(command)) return false;
  if (!isRawUpdate(command)) return true;
  const operators = operatorsOf(command.update);
  const compared = fieldsComparedBy(filter);
  if (operators === undefined || compared === undefined) return true;
  const written = operators.flatMap(([operator, argument]) => [
    ...fieldsNamedBy(argument),
    ...(operator === '$rename' ? Object.values(Object(argument)).map(String) : []),
  ]);
  return written.some((field) => compared.some((each) => overlap(field, each)));
}

/** Whether the filter selects only documents without a value of `field`. `{ field: null }` doesn't: it also matches a list that holds a null. */
function onlySelectsMissing(filter: Record<string, unknown>, field: string): boolean {
  const forms = [documentsMissingOrNull(field), { [field]: { $exists: false } }].map((form) =>
    JSON.stringify(form),
  );
  if (forms.includes(JSON.stringify(filter))) return true;
  if (Object.hasOwn(filter, field) && forms.includes(JSON.stringify({ [field]: filter[field] }))) {
    return true;
  }
  const all: unknown = filter['$and'];
  return (
    Array.isArray(all) &&
    all.some((each) => typeof each === 'object' && each !== null && onlySelectsMissing(each, field))
  );
}

/**
 * Whether an update of `field` leaves every value a document has. Two forms don't, although their filter names the field as missing:
 *
 * - A pipeline that sets a nested field. MongoDB replaces a parent that is no object, such as a number, with an object. A plain `$set` fails there instead.
 * - A path through the elements of a list, such as `items.$[].qty`. The filter reads `$[]` as the name of a field, which no document has, so it selects every document.
 */
function onlyFills({ filter, update }: RawUpdate, field: string): boolean {
  const names = field.split('.');
  if (Array.isArray(update) && names.length > 1) return false;
  return !names.some((name) => name.startsWith('$')) && onlySelectsMissing(filter, field);
}

/** Whether `command`, which writes documents of a source, may leave other values in them than a copy has taken. A delete doesn't, nor does a fill of a field that is missing. */
export function changesValues(command: unknown): boolean {
  if (isDelete(command)) return false;
  if (!isRawUpdate(command)) return true;
  const fields = operatorsOf(command.update)?.flatMap(([operator, argument]) => [
    ...fieldsNamedBy(argument),
    ...(operator === '$rename' ? Object.values(Object(argument)).map(String) : []),
  ]);
  return fields === undefined || !fields.every((field) => onlyFills(command, field));
}

/** Whether an update may remove or overwrite a value that a document has. A fill of a field that is missing doesn't, nor does a `renameField`, whose precheck refuses documents that have the new name already. */
function mayRemoveValues(
  operation: AnyMongoMigrationOperation,
  command: RawUpdate | TypedUpdate,
): boolean {
  if (!isRawUpdate(command)) return true;
  if (isRenameField(operation, command)) return false;
  const fields = fieldsChangedBy(command.update);
  return fields === undefined || !fields.every((field) => onlyFills(command, field));
}

function isRenameField(operation: AnyMongoMigrationOperation, command: RawUpdate): boolean {
  return (
    isMongoDmlOperation(operation) &&
    operation.operationClass !== 'data' &&
    operation.precheck.length > 0 &&
    fieldRewriteOf(operation) !== undefined &&
    Object.hasOwn(command.update, '$rename')
  );
}

const mayInsert = (command: unknown) =>
  (isRawUpdate(command) || isTypedUpdate(command)) && 'upsert' in command && command.upsert;

/** Whether an operation of the run, other than its drop, names the collection. A finished one whose checks decide counts too: it may run again, and then needs the collection. */
function neededBy(
  operations: readonly AnyMongoMigrationOperation[],
  executed: (index: number) => boolean,
  collection: string,
): boolean {
  return operations.some(
    (operation, index) =>
      executed(index) &&
      commandsRunBy(operation).some(
        (command) =>
          !(command instanceof DropCollectionCommand) && namesOf(command).includes(collection),
      ),
  );
}

function namesOf(command: unknown): readonly string[] {
  const target = copyTargetOfCommand(command);
  if (target !== undefined) return [...sourcesOfCopy(command), target.collection];
  const named = (field: string): unknown =>
    typeof command === 'object' && command !== null ? Reflect.get(command, field) : undefined;
  return [named('collection'), named('to')].filter((name) => typeof name === 'string');
}

/** Whether the run still drops a collection, and no other operation of it needs the collection. The user may have dropped it already, as a message of an earlier run says. */
export function isOnlyDropped(
  operations: readonly AnyMongoMigrationOperation[],
  skipped: ReadonlySet<number>,
  collection: string,
): boolean {
  const executed = (index: number) => !skipped.has(index);
  return (
    !neededBy(operations, executed, collection) &&
    operations.some(
      (operation, index) =>
        executed(index) &&
        commandsRunBy(operation).some(
          (command) =>
            command instanceof DropCollectionCommand && command.collection === collection,
        ),
    )
  );
}

/** What an earlier run has finished: all of it, and what doesn't run again. */
interface Finished {
  readonly finished: ReadonlySet<number>;
  readonly skipped: ReadonlySet<number>;
}

/**
 * The first of `operations` that this run executes and that still removes documents that a finished copy selects from its source, or values in them; none when none does. The collection is followed through the renames that are still to come. The database says whether a removal would remove anything now. When another operation of the run may write to the collection first, the answer is that it does. A finished operation before the copy is no removal: in a run that isn't interrupted it comes first, too.
 */
export async function removalToCome(
  operations: readonly AnyMongoMigrationOperation[],
  { finished, skipped }: Finished,
  copied: CopiedSource,
  { database, finds, checkHolds }: RemovalQuestions,
): Promise<SourceToCome> {
  const executed = (index: number) => !skipped.has(index);
  const affects = (command: unknown, all = false) =>
    finds(findAffected(command, all ? { ...copied, selection: {} } : copied)).catch(() => true);
  const copies = new Map<number, string>();
  const calledBy = new Map<number, string>();
  const alreadyMade: number[] = [];
  const openUpdates: number[] = [];
  const writers = new Set<number>();
  const removal = (index: number, kind: RemovalToCome['kind']): RemovalToCome => {
    const makeTargets = [...copies].flatMap(([copy, target]) =>
      operations.flatMap((operation, each) =>
        each < copy &&
        !finished.has(each) &&
        commandsRunBy(operation).some((command) => namesOf(command).includes(target))
          ? [each]
          : [],
      ),
    );
    const endsWithoutReaders = (kind === 'drop' || kind === 'replace') && copies.size === 0;
    const before = [
      ...new Set([
        ...copies.keys(),
        ...makeTargets,
        ...(endsWithoutReaders && !added ? [] : writers),
      ]),
    ].sort((a, b) => a - b);
    return {
      index,
      kind,
      keepsCollection: neededBy(
        operations,
        (each) => executed(each) && !before.includes(each),
        copied.source,
      ),
      before,
      alreadyMade,
      laterNames: [...new Set(before.flatMap((each) => calledBy.get(each) ?? []))].filter(
        (each) => each !== copied.source,
      ),
    };
  };
  let name = copied.source;
  /** Whether an operation may have added a document by then, or changed one. */
  let added = false;
  let changed = false;
  for (const [index, operation] of operations.entries()) {
    if (!executed(index)) continue;
    const beforeCopy = index < copied.position && finished.has(index);
    for (const command of commandsRunBy(operation)) {
      if (command instanceof RenameCollectionCommand && command.collection === name) {
        name = command.to;
        continue;
      }
      if (endsCollection(command, name, database)) {
        const kind = copyTargetOfCommand(command) === undefined ? 'drop' : 'replace';
        return {
          removal: added || (await affects(command)) ? removal(index, kind) : undefined,
          openUpdates,
        };
      }
      const target = copyTargetOfCommand(command);
      if (target !== undefined && !finished.has(index) && sourcesOfCopy(command).includes(name)) {
        copies.set(index, target.collection);
        calledBy.set(index, name);
      }
      if (!writesDocumentsOf(command, name, database)) continue;
      const written = added || changed;
      if (!written && (await checkHolds(index))) {
        if (!finished.has(index) && changesValues(command) && !alreadyMade.includes(index)) {
          alreadyMade.push(index);
        }
        continue;
      }
      const update = isRawUpdate(command) || isTypedUpdate(command) ? command : undefined;
      if ((!isDelete(command) && update === undefined) || mayInsert(command)) {
        added = true;
        if (update === undefined) {
          writers.add(index);
          calledBy.set(index, name);
          continue;
        }
      }
      if (
        update !== undefined &&
        !finished.has(index) &&
        changesValues(update) &&
        !openUpdates.includes(index)
      ) {
        openUpdates.push(index);
      }
      const removes = update === undefined || mayRemoveValues(operation, update);
      if (removes && !beforeCopy && (written || (await affects(command)))) {
        return {
          removal: removal(index, update === undefined ? 'delete' : 'update'),
          openUpdates,
        };
      }
      writers.add(index);
      calledBy.set(index, name);
      if (update !== undefined && !changed) changed = await affects(command, true);
    }
  }
  return { removal: undefined, openUpdates };
}
