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
  /**
   * Whether the database can show, once the user has done it by hand, that nothing is left of it. `noFilter`: it changes every document each time it runs. `changedFirst`: the operation at `by` may write to the collection before it.
   */
  readonly ends:
    | { readonly kind: 'yes' | 'noFilter' }
    | { readonly kind: 'changedFirst'; readonly by: number };
  /** Whether an operation of the run still renames or reads the collection, so that it has to stay. */
  readonly keepsCollection: boolean;
}

/** What asks the database about a removal. */
export interface RemovalQuestions {
  readonly database: string | undefined;
  /** Runs a read, and says whether it returned a document. */
  readonly finds: (command: AnyMongoCommand) => Promise<boolean>;
}

export function commandsRunBy(operation: AnyMongoMigrationOperation): readonly unknown[] {
  return isMongoDmlOperation(operation)
    ? operation.run.map(({ command }) => command)
    : operation.execute.map(({ command }) => command);
}

function rawMatch(
  collection: string,
  filter: Record<string, unknown>,
  command?: RawDeleteManyCommand,
) {
  return new RawAggregateCommand(collection, [{ $match: filter }, { $limit: 1 }], {
    ...ifDefined('collation', command?.collation),
  });
}

const isDelete = (command: unknown) =>
  command instanceof RawDeleteManyCommand ||
  command instanceof RawDeleteOneCommand ||
  command instanceof RawFindOneAndDeleteCommand ||
  command instanceof DeleteManyCommand ||
  command instanceof DeleteOneCommand ||
  command instanceof FindOneAndDeleteCommand;

const isRawUpdate = (command: unknown): command is RawUpdate =>
  command instanceof RawUpdateManyCommand ||
  command instanceof RawUpdateOneCommand ||
  command instanceof RawFindOneAndUpdateCommand;

const isTypedUpdate = (command: unknown): command is TypedUpdate =>
  command instanceof UpdateManyCommand ||
  command instanceof UpdateOneCommand ||
  command instanceof FindOneAndUpdateCommand;

/** A read that finds a document in `source` that `command`, a delete or an update, selects. */
function findSelected(command: unknown, source: string): AnyMongoCommand {
  if (command instanceof RawDeleteManyCommand) return rawMatch(source, command.filter, command);
  if (
    command instanceof RawDeleteOneCommand ||
    command instanceof RawFindOneAndDeleteCommand ||
    isRawUpdate(command)
  ) {
    return rawMatch(source, command.filter);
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
  return anyDocument(source);
}

const anyDocument = (source: string) => new RawAggregateCommand(source, [{ $limit: 1 }]);

/** Update operators that leave every value a document has, or move it under another name. */
const KEEPS_VALUES: ReadonlySet<string> = new Set(['$setOnInsert', '$addToSet', '$rename']);
const SETS_FIELDS: ReadonlySet<string> = new Set(['$set', '$addFields']);

/** The fields that a raw update may remove or overwrite, or `undefined` when that can't be read from it. */
function fieldsChangedBy(update: RawUpdate['update']): readonly string[] | undefined {
  const stages: readonly Record<string, unknown>[] = Array.isArray(update) ? update : [update];
  const fields: string[] = [];
  for (const [operator, argument] of stages.flatMap((stage) => Object.entries(stage))) {
    if (KEEPS_VALUES.has(operator)) continue;
    if (Array.isArray(update) && !SETS_FIELDS.has(operator) && operator !== '$unset') {
      return undefined;
    }
    if (typeof argument === 'string') fields.push(argument);
    else if (Array.isArray(argument)) fields.push(...argument.map(String));
    else fields.push(...Object.keys(Object(argument)));
  }
  return fields;
}

function onlySelectsMissing(filter: Record<string, unknown>, field: string): boolean {
  const forms = [
    documentsMissingOrNull(field),
    { [field]: null },
    { [field]: { $exists: false } },
    { [field]: { $eq: null } },
  ].map((form) => JSON.stringify(form));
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

/** Whether an update may remove or overwrite a value that a document has. A fill of a field that is missing doesn't. */
function mayRemoveValues(command: RawUpdate | TypedUpdate): boolean {
  if (!isRawUpdate(command)) return true;
  const fields = fieldsChangedBy(command.update);
  return (
    fields === undefined || !fields.every((field) => onlySelectsMissing(command.filter, field))
  );
}

/** Whether the filter of an update names a field that the update changes, so that a document it has changed can fall out of it. */
function selectsWhatIsLeft(command: RawUpdate | TypedUpdate): boolean {
  if (!isRawUpdate(command)) return true;
  const fields = fieldsChangedBy(command.update);
  const filter = JSON.stringify(command.filter);
  return fields === undefined
    ? filter !== '{}'
    : fields.some((field) => filter.includes(`"${field}"`) || filter.includes(`"$${field}`));
}

const mayInsert = (command: unknown) =>
  (isRawUpdate(command) || isTypedUpdate(command)) && 'upsert' in command && command.upsert;

/** Whether an operation of the run renames the collection or reads it for a copy. */
function neededBy(
  operations: readonly AnyMongoMigrationOperation[],
  executed: (index: number) => boolean,
  source: string,
): boolean {
  return operations.some(
    (operation, index) =>
      executed(index) &&
      commandsRunBy(operation).some(
        (command) =>
          (command instanceof RenameCollectionCommand && command.collection === source) ||
          (copyTargetOfCommand(command) !== undefined && sourcesOfCopy(command).includes(source)),
      ),
  );
}

/** Whether the run still drops a collection, and neither renames it nor copies from it first. The user may have dropped it already, as a message of an earlier run says. */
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

/**
 * The first of `operations` that this run executes and that still removes documents of the collection `source`, or values in them; `undefined` when none does. `skipped` holds the indexes of those it doesn't execute. The collection is followed through the renames that are still to come. The database says whether a removal would remove anything now. When it can't, or when another operation of the run may write to the collection first, the answer is that it does.
 */
export async function removalToCome(
  operations: readonly AnyMongoMigrationOperation[],
  skipped: ReadonlySet<number>,
  source: string,
  { database, finds }: RemovalQuestions,
): Promise<RemovalToCome | undefined> {
  const executed = (index: number) => !skipped.has(index);
  const found = (command: AnyMongoCommand) => finds(command).catch(() => true);
  const keepsCollection = neededBy(operations, executed, source);
  let name = source;
  /** The operations that may add a document, and that may change one, before the removal. */
  let addedBy: number | undefined;
  let changedBy: number | undefined;
  for (const [index, operation] of operations.entries()) {
    if (!executed(index)) continue;
    for (const command of commandsRunBy(operation)) {
      if (command instanceof RenameCollectionCommand && command.collection === name) {
        name = command.to;
        continue;
      }
      if (endsCollection(command, name, database)) {
        const kind = copyTargetOfCommand(command) === undefined ? 'drop' : 'replace';
        if (addedBy !== undefined) {
          return { index, kind, ends: { kind: 'changedFirst', by: addedBy }, keepsCollection };
        }
        return (await found(anyDocument(source)))
          ? { index, kind, ends: { kind: 'yes' }, keepsCollection }
          : undefined;
      }
      if (!writesDocumentsOf(command, name, database)) continue;
      const update = isRawUpdate(command) || isTypedUpdate(command) ? command : undefined;
      if (!isDelete(command) && update === undefined) {
        addedBy ??= index;
        continue;
      }
      if (mayInsert(command)) addedBy ??= index;
      const writtenBy = addedBy ?? changedBy;
      if (update !== undefined && !mayRemoveValues(update)) {
        if (writtenBy !== undefined || (await found(findSelected(command, source)))) {
          changedBy ??= index;
        }
        continue;
      }
      const kind = update === undefined ? 'delete' : 'update';
      if (writtenBy !== undefined && writtenBy !== index) {
        return { index, kind, ends: { kind: 'changedFirst', by: writtenBy }, keepsCollection };
      }
      if (await found(findSelected(command, source))) {
        const ends = update === undefined || selectsWhatIsLeft(update) ? 'yes' : 'noFilter';
        return { index, kind, ends: { kind: ends }, keepsCollection };
      }
    }
  }
  return undefined;
}
