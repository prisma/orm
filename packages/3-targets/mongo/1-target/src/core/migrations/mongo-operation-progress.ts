import type { CollectionIdentity, FinishedOperation } from '@internal/family-mongo/control-adapter';

function fieldOf(value: unknown, field: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}

function textOf(value: unknown, field: string): string | undefined {
  const text = fieldOf(value, field);
  return typeof text === 'string' ? text : undefined;
}

/** The commands as text that is the same for the same commands: MongoDB keeps the order of a document's fields, as `ops.json` does. */
function comparable(commands: readonly unknown[]): string {
  return JSON.stringify(commands);
}

/** The operation of `ops.json` as a record holds it. */
export function finishedOperationOf(operation: unknown): FinishedOperation {
  const run = fieldOf(operation, 'run');
  const execute = fieldOf(operation, 'execute');
  const postcheck = fieldOf(operation, 'postcheck');
  const steps: readonly unknown[] = Array.isArray(run)
    ? run
    : Array.isArray(execute)
      ? execute
      : [];
  return {
    id: textOf(operation, 'id') ?? '',
    commands: steps.map((step) => fieldOf(step, 'command')),
    unchecked: Array.isArray(run) && !(Array.isArray(postcheck) && postcheck.length > 0),
  };
}

/** The collection an aggregate's `$out` or `$merge` writes into, in the database it reads. */
function copyTargetOf(command: unknown): { readonly into: string; readonly replaces: boolean }[] {
  const pipeline = fieldOf(command, 'pipeline');
  if (!Array.isArray(pipeline)) return [];
  const stages: readonly unknown[] = pipeline;
  return stages.flatMap((stage) => {
    const out = fieldOf(stage, '$out');
    const merge = fieldOf(stage, '$merge');
    const mergeInto = fieldOf(merge, 'into') ?? merge;
    const into =
      out === undefined
        ? typeof mergeInto === 'string'
          ? mergeInto
          : textOf(mergeInto, 'coll')
        : typeof out === 'string'
          ? out
          : textOf(out, 'coll');
    return into === undefined ? [] : [{ into, replaces: out !== undefined }];
  });
}

/** The names of collections `operation` works on. */
export function collectionsNamedBy({ commands }: FinishedOperation): readonly string[] {
  return [
    ...new Set(
      commands.flatMap((command) => [
        ...[textOf(command, 'collection'), textOf(command, 'to')].flatMap((name) => name ?? []),
        ...copyTargetOf(command).map(({ into }) => into),
      ]),
    ),
  ];
}

const NAME_COMMANDS: ReadonlySet<string | undefined> = new Set([
  'createCollection',
  'dropCollection',
  'renameCollection',
]);

/** The names that mean another collection, or none, once `operation` has finished. */
function namesReplacedBy({ commands }: FinishedOperation): readonly string[] {
  return commands.flatMap((command) => {
    const named = [textOf(command, 'collection'), textOf(command, 'to')].flatMap(
      (name) => name ?? [],
    );
    return [
      ...(NAME_COMMANDS.has(textOf(command, 'kind')) ? named : []),
      ...copyTargetOf(command).flatMap(({ into, replaces }) => (replaces ? [into] : [])),
    ];
  });
}

/**
 * The finished operations that only the record can tell have run, because the checks can't: a drop, a rename or a create of a collection, a data transform without a check, and every operation on a name that a later finished one dropped, renamed or made anew. For any other operation its checks say more than the record, since they also see what was written after it.
 */
export function operationsKnownByRecord(
  finished: readonly FinishedOperation[],
): readonly FinishedOperation[] {
  return finished.filter((operation, index) => {
    if (operation.unchecked) return true;
    if (operation.commands.some((command) => NAME_COMMANDS.has(textOf(command, 'kind')))) {
      return true;
    }
    const replacedLater = new Set(finished.slice(index + 1).flatMap(namesReplacedBy));
    return collectionsNamedBy(operation).some((name) => replacedLater.has(name));
  });
}

/** The first of the operations {@link operationsKnownByRecord} gives that is no longer in `migration`, in the same order and with the same commands; `undefined` when all are. */
export function operationMissingFrom(
  finished: readonly FinishedOperation[],
  migration: readonly FinishedOperation[],
): FinishedOperation | undefined {
  let from = 0;
  for (const operation of operationsKnownByRecord(finished)) {
    const commands = comparable(operation.commands);
    const found = migration.findIndex(
      (candidate, index) => index >= from && comparable(candidate.commands) === commands,
    );
    if (found === -1) return operation;
    from = found + 1;
  }
  return undefined;
}

/** How many operations of `migration` lie up to the last one that `finished` holds: a run that repeats them says nothing new until it has passed that one. */
export function lengthCoveredBy(
  finished: readonly FinishedOperation[],
  migration: readonly FinishedOperation[],
): number {
  const recorded = new Set(finished.map(({ commands }) => comparable(commands)));
  return migration.map(({ commands }) => recorded.has(comparable(commands))).lastIndexOf(true) + 1;
}

/** The collections that `finished` left and the database has now, as MongoDB identifies them. */
export function collectionsLeftBy(
  finished: readonly FinishedOperation[],
  live: readonly CollectionIdentity[],
): readonly CollectionIdentity[] {
  const named = new Set(finished.flatMap(collectionsNamedBy));
  return live.filter(({ name }) => named.has(name));
}

/** The recorded collections that the database no longer has under their name, or has as another collection. Those that `interrupted` works on are left out: it may have changed them before it stopped. */
export function collectionsReplacedSince(
  recorded: readonly CollectionIdentity[],
  live: readonly CollectionIdentity[],
  interrupted: FinishedOperation | undefined,
): readonly CollectionIdentity[] {
  const inDoubt = new Set(interrupted === undefined ? [] : collectionsNamedBy(interrupted));
  return recorded.filter(
    ({ name, uuid }) =>
      !inDoubt.has(name) && !live.some((each) => each.name === name && each.uuid === uuid),
  );
}
