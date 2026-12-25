import { createHash } from 'node:crypto';
import type {
  CollectionIdentity,
  FinishedCommand,
  FinishedOperation,
} from '@internal/family-mongo/control-adapter';
import { ifDefined } from '@internal/utils/defined';
import { copiesInto, copyTargetOfCommand } from './mongo-copy-target';

function fieldOf(value: unknown, field: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}

function textOf(value: unknown, field: string): string | undefined {
  const text = fieldOf(value, field);
  return typeof text === 'string' ? text : undefined;
}

function finishedCommandOf(command: unknown): FinishedCommand {
  const target = copyTargetOfCommand(command);
  return {
    kind: textOf(command, 'kind') ?? '',
    ...ifDefined('collection', textOf(command, 'collection')),
    ...ifDefined('to', textOf(command, 'to')),
    ...ifDefined(
      'copiesInto',
      target && {
        stage: target.stage,
        collection: target.collection,
        ...ifDefined('database', target.database),
      },
    ),
  };
}

/** The operation of `ops.json` as the record of an unfinished migration holds it. The hash is of the commands alone, so an operation keeps it when its id, its label or its checks change. */
export function finishedOperationOf(operation: unknown): FinishedOperation {
  const run = fieldOf(operation, 'run');
  const execute = fieldOf(operation, 'execute');
  const postcheck = fieldOf(operation, 'postcheck');
  const steps: readonly unknown[] = Array.isArray(run)
    ? run
    : Array.isArray(execute)
      ? execute
      : [];
  const commands = steps.map((step) => fieldOf(step, 'command'));
  return {
    id: textOf(operation, 'id') ?? '',
    hash: createHash('sha256').update(JSON.stringify(commands)).digest('hex'),
    commands: commands.map(finishedCommandOf),
    unchecked: Array.isArray(run) && !(Array.isArray(postcheck) && postcheck.length > 0),
  };
}

/** The name of the run's own database, or `undefined` when it isn't known. Only a copy that names a database needs it. */
type OwnDatabase = string | undefined;

type CopiesInto = NonNullable<FinishedCommand['copiesInto']>;

/** What `command` copies into in the run's own database. */
function copyTargetIn(
  database: OwnDatabase,
  { copiesInto: target }: FinishedCommand,
): readonly CopiesInto[] {
  return target !== undefined &&
    copiesInto({ ...target, database: target.database }, target.collection, database)
    ? [target]
    : [];
}

/** Whether a copy of `operations` names the database it writes into. */
export function copiesNameDatabase(operations: readonly FinishedOperation[]): boolean {
  return operations.some(({ commands }) =>
    commands.some((command) => command.copiesInto?.database !== undefined),
  );
}

function namesIn({ collection, to }: FinishedCommand): readonly string[] {
  return [collection, to].flatMap((name) => name ?? []);
}

/** The names of collections `operation` works on. */
export function collectionsNamedBy(
  { commands }: FinishedOperation,
  database: OwnDatabase,
): readonly string[] {
  return [
    ...new Set(
      commands.flatMap((command) => [
        ...namesIn(command),
        ...copyTargetIn(database, command).map(({ collection }) => collection),
      ]),
    ),
  ];
}

const NAME_COMMANDS: ReadonlySet<string> = new Set([
  'createCollection',
  'dropCollection',
  'renameCollection',
]);

/** The names that mean another collection, or none, once `operation` has finished. */
export function namesReplacedBy(
  { commands }: FinishedOperation,
  database: OwnDatabase,
): readonly string[] {
  return commands.flatMap((command) => [
    ...(NAME_COMMANDS.has(command.kind) ? namesIn(command) : []),
    ...copyTargetIn(database, command).flatMap(({ stage, collection }) =>
      stage === '$out' ? [collection] : [],
    ),
  ]);
}

/**
 * The finished operations that only the record can tell have run, because the checks can't: a drop, a rename or a create of a collection, a data transform without a check, and every operation on a name that a later finished one dropped, renamed or made anew. For any other operation its checks say more than the record, since they also see what was written after it.
 */
export function operationsKnownByRecord(
  finished: readonly FinishedOperation[],
  database: OwnDatabase,
): readonly FinishedOperation[] {
  return finished.filter((operation, index) => {
    if (operation.unchecked) return true;
    if (operation.commands.some(({ kind }) => NAME_COMMANDS.has(kind))) return true;
    const replacedLater = new Set(
      finished.slice(index + 1).flatMap((later) => namesReplacedBy(later, database)),
    );
    return collectionsNamedBy(operation, database).some((name) => replacedLater.has(name));
  });
}

/** The first of the operations {@link operationsKnownByRecord} gives that is no longer in `migration`, in the same order and with the same commands; `undefined` when all are. */
export function operationMissingFrom(
  finished: readonly FinishedOperation[],
  migration: readonly FinishedOperation[],
  database: OwnDatabase,
): FinishedOperation | undefined {
  let from = 0;
  for (const operation of operationsKnownByRecord(finished, database)) {
    const found = migration.findIndex(
      ({ hash }, index) => index >= from && hash === operation.hash,
    );
    if (found === -1) return operation;
    from = found + 1;
  }
  return undefined;
}

/** A collection the database has. A view and a time series have no uuid. */
export interface LiveCollection {
  readonly name: string;
  readonly uuid: string | undefined;
}

const NEEDS_COLLECTION: ReadonlySet<string> = new Set([
  'createCollection',
  'createIndex',
  'collMod',
]);

/** The collections that `finished` left, as MongoDB identifies them. One that has to exist after these operations and doesn't is recorded as missing, so that a later run sees that somebody dropped it. */
export function collectionsLeftBy(
  finished: readonly FinishedOperation[],
  live: readonly LiveCollection[],
  database: OwnDatabase,
): readonly CollectionIdentity[] {
  const hasToExist = new Map<string, boolean>();
  const note = (name: string, needed: boolean) =>
    hasToExist.set(name, needed || hasToExist.get(name) === true);
  for (const command of finished.flatMap(({ commands }) => commands)) {
    const { kind, collection, to } = command;
    if (collection !== undefined) {
      if (kind === 'dropCollection' || kind === 'renameCollection') hasToExist.delete(collection);
      else note(collection, NEEDS_COLLECTION.has(kind));
    }
    if (to !== undefined) note(to, true);
    for (const target of copyTargetIn(database, command)) {
      note(target.collection, target.stage === '$out');
    }
  }
  return [...hasToExist].flatMap(([name, needed]): readonly CollectionIdentity[] => {
    const found = live.find((each) => each.name === name);
    if (found === undefined) return needed ? [{ name, uuid: null }] : [];
    return found.uuid === undefined ? [] : [{ name, uuid: found.uuid }];
  });
}

/** The recorded collections that the database no longer has under their name, or has as another collection. Those that `interrupted` drops, renames or replaces are left out: it may have done so before it stopped. */
export function collectionsReplacedSince(
  recorded: readonly CollectionIdentity[],
  live: readonly LiveCollection[],
  interrupted: FinishedOperation | undefined,
  database: OwnDatabase,
): readonly CollectionIdentity[] {
  const inDoubt = new Set(interrupted === undefined ? [] : namesReplacedBy(interrupted, database));
  return recorded.filter(
    ({ name, uuid }) =>
      !inDoubt.has(name) && !live.some((each) => each.name === name && each.uuid === uuid),
  );
}
