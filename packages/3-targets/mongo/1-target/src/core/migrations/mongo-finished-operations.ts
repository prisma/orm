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
  const postcheck = fieldOf(operation, 'postcheck');
  const commands = commandsOf(operation);
  return {
    id: textOf(operation, 'id') ?? '',
    hash: createHash('sha256').update(JSON.stringify(commands)).digest('hex'),
    commands: commands.map(finishedCommandOf),
    unchecked: Array.isArray(run) && !(Array.isArray(postcheck) && postcheck.length > 0),
  };
}

/** The name of the run's own database, or `undefined` when it isn't known. Only a copy that names a database needs it. */
export type OwnDatabase = string | undefined;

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

/** The steps of an operation of `ops.json`, whole. */
export function commandsOf(operation: unknown): readonly unknown[] {
  const run = fieldOf(operation, 'run');
  const execute = fieldOf(operation, 'execute');
  const steps: readonly unknown[] = Array.isArray(run)
    ? run
    : Array.isArray(execute)
      ? execute
      : [];
  return steps.map((step) => fieldOf(step, 'command'));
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

/** Whether only the record can tell that `operation` has run, because its checks can't: a drop, a rename or a create of a collection, a data transform without a check, a `$out`, and any operation on a name that one of the finished operations after it, `later`, dropped, renamed or made anew. For any other operation its checks say more than the record, since they also see what was written after it. */
export function decidedByRecord(
  operation: FinishedOperation,
  later: readonly FinishedOperation[],
  database: OwnDatabase,
): boolean {
  if (operation.unchecked) return true;
  if (
    operation.commands.some(
      ({ kind, copiesInto: target }) => NAME_COMMANDS.has(kind) || target?.stage === '$out',
    )
  ) {
    return true;
  }
  const replacedLater = new Set(later.flatMap((each) => namesReplacedBy(each, database)));
  return collectionsNamedBy(operation, database).some((name) => replacedLater.has(name));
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

/** The collections that the operations of `finished` about which the record decides have written or left. One that they only read, or where only checks decide, does no harm when somebody replaces it. */
function collectionsHeldByRecord(
  finished: readonly FinishedOperation[],
  database: OwnDatabase,
): ReadonlySet<string> {
  const names = new Set<string>();
  for (const [index, operation] of finished.entries()) {
    if (!decidedByRecord(operation, finished.slice(index + 1), database)) continue;
    for (const command of operation.commands) {
      const { collection, to, copiesInto: target } = command;
      if (to !== undefined) names.add(to);
      for (const { collection: into } of copyTargetIn(database, command)) names.add(into);
      if (to === undefined && target === undefined && collection !== undefined) {
        names.add(collection);
      }
    }
  }
  return names;
}

/** The recorded collections that the record decides about and that the database no longer has under their name, or has as another collection. Those that `interrupted` drops, renames or replaces are left out: it may have done so before it stopped. */
export function collectionsReplacedSince(
  recorded: readonly CollectionIdentity[],
  finished: readonly FinishedOperation[],
  live: readonly LiveCollection[],
  interrupted: FinishedOperation | undefined,
  database: OwnDatabase,
): readonly CollectionIdentity[] {
  const held = collectionsHeldByRecord(finished, database);
  const inDoubt = new Set(interrupted === undefined ? [] : namesReplacedBy(interrupted, database));
  return recorded.filter(
    ({ name, uuid }) =>
      held.has(name) &&
      !inDoubt.has(name) &&
      !live.some((each) => each.name === name && each.uuid === uuid),
  );
}
