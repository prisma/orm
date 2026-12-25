import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CollModCommand,
  CreateCollectionCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  type MongoMigrationPlanOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import { deepEqual } from '@internal/mongo-schema-ir';
import { asDriverReads } from './filter-evaluator';
import {
  addConditionsCommand,
  KEEP_RULE_TEXT,
  referenceNote,
  setValidatorCommand,
  WRITTEN_REFERENCE_TEXT,
} from './mongo-replaced-validators';
import { sourceOnOneLine } from './op-factory-call';

type CollectionInfo = Readonly<Record<string, unknown>>;

/** A validator as `listCollections` reports it. */
export interface LiveValidator {
  /** The name the collection has in the database now, which an operation still to run may change. */
  readonly collection: string;
  readonly validator: Readonly<Record<string, unknown>>;
  readonly validationLevel: unknown;
  readonly validationAction: unknown;
}

/** An operation of a migration on disk. Those `db update` and `db init` plan from the contract are not among them: the plan prints what they remove. An extension's migrations are, whichever command applies them. */
export interface MigrationOperation {
  readonly operation: AnyMongoMigrationOperation;
  readonly migration: string;
  readonly space: string;
}

/** An operation that would remove conditions, beside the `$jsonSchema`, that a validator has now. */
export interface RemovedConditions extends MigrationOperation {
  /** The name the collection has after the run. */
  readonly collection: string;
  readonly live: LiveValidator;
  readonly conditions: readonly string[];
  /** The value of each. For a `$and` of which an earlier operation accepted a part, that is what is left of it. */
  readonly values: Validator;
  /** The validator the operation sets. */
  readonly validator: Validator;
}

function liveValidatorOf(info: CollectionInfo): LiveValidator | undefined {
  const { options } = info;
  if (typeof options !== 'object' || options === null) return undefined;
  const validator: unknown = Reflect.get(options, 'validator');
  if (typeof validator !== 'object' || validator === null) return undefined;
  return {
    collection: String(info['name']),
    validator: Object.fromEntries(Object.entries(validator)),
    validationLevel: Reflect.get(options, 'validationLevel') ?? 'strict',
    validationAction: Reflect.get(options, 'validationAction') ?? 'error',
  };
}

function commandsOf(operation: AnyMongoMigrationOperation) {
  return isMongoDmlOperation(operation) ? [] : operation.execute.map(({ command }) => command);
}

type Validator = Readonly<Record<string, unknown>>;
type ValidatorChange = CollModCommand & { readonly validator: Validator };

/** Whether a command sets a whole validator, or removes one. */
function isValidatorChange(command: unknown): command is ValidatorChange {
  return command instanceof CollModCommand && command.validator !== undefined;
}

/** Whether a command sets a validator, or only its level or action. */
function setsValidation(command: unknown): command is CollModCommand {
  return (
    command instanceof CollModCommand &&
    [command.validator, command.validationLevel, command.validationAction].some(
      (option) => option !== undefined,
    )
  );
}

export function setsValidator(operation: AnyMongoMigrationOperation): boolean {
  return commandsOf(operation).some(isValidatorChange);
}

function entriesOfAnd(value: unknown): readonly Validator[] {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'object' && entry !== null)
    : [];
}

/**
 * Whether `conditions`, a validator or the option `removeConditions`, has the condition `name` with this value: by itself, or in an entry of its `$and`, which means the same to MongoDB. It has a `$and` when it has every condition of every entry.
 */
function holds(conditions: Validator, name: string, value: unknown): boolean {
  const places = [conditions, ...entriesOfAnd(conditions['$and'])];
  const read = asDriverReads(value);
  if (
    places.some(
      (place) => Object.hasOwn(place, name) && deepEqual(asDriverReads(place[name]), read),
    )
  ) {
    return true;
  }
  const entries = name === '$and' ? entriesOfAnd(value) : [];
  return entries.length > 0 && entries.every((entry) => holdsAll(conditions, entry));
}

function holdsAll(conditions: Validator, wanted: Validator): boolean {
  return Object.entries(wanted).every(([name, value]) => holds(conditions, name, value));
}

/** The conditions of a `$and`, each as an entry of its own. */
function conditionsOfAnd(value: unknown): readonly Validator[] {
  return entriesOfAnd(value).flatMap((entry) =>
    Object.entries(entry).map(([name, inner]) => ({ [name]: inner })),
  );
}

function moveKey<T>(map: Map<string, T>, from: string, to: string): void {
  const value = map.get(from);
  map.delete(from);
  if (value !== undefined) map.set(to, value);
}

/**
 * The conditions beside the `$jsonSchema` that the database holds now, followed one by one through operations that are still to run. It knows each collection by the name it has after the operations so far. A `$jsonSchema` somebody changed by hand is not followed, because the runner does not have the contract the migration starts from; `db verify` fails on it.
 */
class HeldConditions {
  /** What the database reports now. */
  private readonly collections: Map<string, CollectionInfo>;
  private readonly held = new Map<
    string,
    { readonly live: LiveValidator; readonly conditions: Map<string, unknown> }
  >();
  /** The collections whose validator, or its level or action, an operation still to run sets, so that what the database reports now says nothing about a later change of it. */
  private readonly changed = new Map<string, true>();

  constructor(collections: readonly CollectionInfo[]) {
    this.collections = new Map(collections.map((info) => [String(info['name']), info]));
    for (const [name, info] of this.collections) {
      const live = liveValidatorOf(info);
      if (live === undefined) continue;
      const { $jsonSchema: _schema, ...conditions } = live.validator;
      this.held.set(name, { live, conditions: new Map(Object.entries(conditions)) });
    }
  }

  /** The collections as `listCollections` would report them after the renames and drops so far, or `undefined` when an earlier operation changes a validator that `operation` sets. */
  listingFor(operation: AnyMongoMigrationOperation): readonly CollectionInfo[] | undefined {
    const changedBefore = commandsOf(operation).some(
      (command) => setsValidation(command) && this.changed.has(command.collection),
    );
    return changedBefore
      ? undefined
      : [...this.collections].map(([name, info]) => ({ ...info, name }));
  }

  /**
   * Goes through an operation that is still to run, and gives the conditions it would remove. One that it sets to the same value, also in its `$and`, stays, and one that its author named in `removeConditions` with that value is followed no further, except for the parts of a `$and` that the operation keeps. One that is reported is still followed, so that every operation that would remove it is named.
   */
  pass(entry: MigrationOperation): readonly RemovedConditions[] {
    const removed: RemovedConditions[] = [];
    for (const command of commandsOf(entry.operation)) {
      if (isValidatorChange(command)) {
        const found = this.removedBy(entry, command);
        if (found !== undefined) removed.push(found);
      }
      if (setsValidation(command)) this.changed.set(command.collection, true);
      if (command instanceof DropCollectionCommand) {
        for (const map of [this.collections, this.held, this.changed]) {
          map.delete(command.collection);
        }
      }
      if (command instanceof RenameCollectionCommand) {
        moveKey(this.collections, command.collection, command.to);
        moveKey(this.held, command.collection, command.to);
        moveKey(this.changed, command.collection, command.to);
      }
    }
    return removed;
  }

  private removedBy(
    entry: MigrationOperation,
    { collection, validator }: ValidatorChange,
  ): RemovedConditions | undefined {
    const held = this.held.get(collection);
    if (held === undefined) return undefined;
    const accepted = entry.operation.meta?.removeConditions ?? {};
    const keeps = (entry: Validator) => holdsAll(validator, entry);
    const values = new Map<string, unknown>();
    for (const [name, value] of held.conditions) {
      if (holds(validator, name, value)) continue;
      if (!holds(accepted, name, value)) {
        values.set(name, value);
        continue;
      }
      const kept = name === '$and' ? conditionsOfAnd(value).filter(keeps) : [];
      if (kept.length === 0) held.conditions.delete(name);
      else held.conditions.set(name, kept);
    }
    if (values.size === 0) return undefined;
    return {
      ...entry,
      collection,
      live: held.live,
      conditions: [...values.keys()],
      values: Object.fromEntries(values),
      validator,
    };
  }
}

/**
 * What a run's operations would remove, found before the first one runs, from the validators the database has now. `isDone` says whether the run will skip an operation, given the collections as they will be at its turn. An operation that is done excuses no later one: the database does not show whether the operation or somebody by hand added a condition.
 */
export async function conditionsRemovedByRun(
  entries: readonly MigrationOperation[],
  collections: readonly CollectionInfo[],
  isDone: (
    operation: MongoMigrationPlanOperation,
    listing: readonly CollectionInfo[],
  ) => Promise<boolean>,
): Promise<readonly RemovedConditions[]> {
  const held = new HeldConditions(collections);
  const found: RemovedConditions[] = [];
  for (const [index, entry] of entries.entries()) {
    const { operation } = entry;
    if (isMongoDmlOperation(operation)) continue;
    const listing = held.listingFor(operation);
    if (listing !== undefined && (await isDone(operation, listing))) continue;
    const later = entries.slice(index + 1).map((next) => next.operation);
    found.push(...held.pass(entry).map((removed) => renamedBy(later, removed)));
  }
  return found;
}

/**
 * What an operation whose turn it is would remove from the validators the database has now. `earlier` and `later` are all other operations of the plan. A condition that an earlier one sets to the same value was not in the database when the run started, or the look before the run would have named this operation. It is in `ops.json`, so it is not lost.
 */
export function conditionsRemovedNow(
  entry: MigrationOperation,
  collections: readonly CollectionInfo[],
  { earlier, later }: Readonly<Record<'earlier' | 'later', readonly AnyMongoMigrationOperation[]>>,
): readonly RemovedConditions[] {
  const setEarlier = validatorsSetBy(earlier);
  return new HeldConditions(collections).pass(entry).flatMap((removed) => {
    const { live } = removed;
    const lost = (name: string) =>
      !(setEarlier.get(live.collection) ?? []).some((validator) =>
        holds(validator, name, live.validator[name]),
      );
    const conditions = removed.conditions.filter(lost);
    return conditions.length === 0 ? [] : [renamedBy(later, { ...removed, conditions })];
  });
}

/** The same finding, with the name the collection has after the operations that follow, or the last one it has when one of them drops it. */
function renamedBy(
  later: readonly AnyMongoMigrationOperation[],
  removed: RemovedConditions,
): RemovedConditions {
  let { collection } = removed;
  for (const command of later.flatMap(commandsOf)) {
    if (command instanceof DropCollectionCommand && command.collection === collection) break;
    if (command instanceof RenameCollectionCommand && command.collection === collection) {
      collection = command.to;
    }
  }
  return { ...removed, collection };
}

/** Every validator the operations set, by the name its collection has after them. */
function validatorsSetBy(
  operations: readonly AnyMongoMigrationOperation[],
): ReadonlyMap<string, readonly Validator[]> {
  const set = new Map<string, readonly Validator[]>();
  for (const command of operations.flatMap(commandsOf)) {
    if (command instanceof CollModCommand || command instanceof CreateCollectionCommand) {
      const { collection, validator } = command;
      if (validator !== undefined) set.set(collection, [...(set.get(collection) ?? []), validator]);
    }
    if (command instanceof DropCollectionCommand) set.delete(command.collection);
    if (command instanceof RenameCollectionCommand) moveKey(set, command.collection, command.to);
  }
  return set;
}

const isOfExtension = ({ space }: MigrationOperation) => space !== APP_SPACE_ID;

function counted(names: readonly string[]) {
  return names.length === 1
    ? { conditions: `the condition ${names[0]}`, them: 'it' }
    : { conditions: `the conditions ${names.join(', ')}`, them: 'them' };
}

function valuesOf(conditions: Validator, names: readonly string[]): Validator {
  return Object.fromEntries(names.map((name) => [name, conditions[name]]));
}

/** The option as `migration.ts` takes it, which accepts `conditions` beside what the operation accepts already. */
function acceptText({ meta }: AnyMongoMigrationOperation, conditions: Validator): string {
  return `removeConditions: ${sourceOnOneLine({ ...meta?.removeConditions, ...conditions })}`;
}

/** That an operation's `removeConditions` has a condition of the name, but with another value. */
function otherValueText(removed: RemovedConditions): string {
  const accepted = removed.operation.meta?.removeConditions ?? {};
  const names = removed.conditions.filter((name) => Object.hasOwn(accepted, name));
  if (names.length === 0) return '';
  const values = sourceOnOneLine(valuesOf(accepted, names));
  const advice = isOfExtension(removed)
    ? ''
    : ' An operation can name only one value of a condition. If another database holds the one it names, leave the option as it is, and run the line above that removes the condition from this database.';
  return ` Its removeConditions names ${names.join(', ')} with another value than this database holds: ${values}.${advice}`;
}

/** The conditions that the operation sets to another value. */
function replacedOf({ conditions, validator }: RemovedConditions): readonly string[] {
  return conditions.filter((name) => Object.hasOwn(validator, name));
}

/** The conditions that go into one `$and` with the operation's own: an object holds one `$and`, so when there is one to write, it takes the entries of the database's too. */
function joinedOf(removed: RemovedConditions): readonly string[] {
  const replaced = replacedOf(removed);
  return removed.conditions.filter(
    (name) => replaced.includes(name) || (name === '$and' && replaced.length > 0),
  );
}

/** How to keep a rule in an operation that sets a condition of the same name to another value: the whole `$and`, with what the operation has already. */
function joinText(removed: RemovedConditions): string {
  const { values, validator } = removed;
  const names = replacedOf(removed);
  if (names.length === 0) return '';
  const others = names.filter((name) => name !== '$and');
  const missing = joinedOf(removed).includes('$and')
    ? entriesOfAnd(values['$and']).filter((entry) => !holdsAll(validator, entry))
    : [];
  const entries = [
    ...entriesOfAnd(validator['$and']),
    ...others.map((name) => valuesOf(validator, [name])),
    ...others.map((name) => valuesOf(values, [name])),
    ...missing,
  ];
  const places = Object.hasOwn(validator, '$and') ? ['$and', ...others] : others;
  return ` It sets ${names.join(', ')} to another value. To keep both, write into its validator in place of its ${places.join(', ')}: $and: ${sourceOnOneLine(entries)}.`;
}

/** The conditions to write beside the operation's `$jsonSchema`. */
function keptBeside(removed: RemovedConditions): readonly string[] {
  const joined = joinedOf(removed);
  return removed.conditions.filter((name) => !joined.includes(name));
}

function besideText({ values }: RemovedConditions, names: readonly string[]): string {
  return `beside its own $jsonSchema: ${sourceOnOneLine(valuesOf(values, names)).slice(2, -2)}`;
}

/** Whether every operation needs the same text to keep all the conditions `names`, so that the message can give it once. */
function keepsAlike(
  removed: readonly [RemovedConditions, ...RemovedConditions[]],
  names: readonly string[],
): boolean {
  const text = besideText(removed[0], names);
  return removed.every(
    (entry) => keptBeside(entry).length === names.length && besideText(entry, names) === text,
  );
}

function operationText(removed: RemovedConditions, alike: boolean): string {
  const { operation, migration, space, conditions } = removed;
  const extension = isOfExtension(removed);
  const owner = extension ? ` of extension ${JSON.stringify(space)}` : '';
  const keep = alike || extension ? [] : keptBeside(removed);
  return [
    `- Operation ${operation.id} of migration ${migration}${owner} would remove ${counted(conditions).conditions}.`,
    otherValueText(removed),
    extension ? '' : joinText(removed),
    keep.length === 0
      ? ''
      : ` To keep ${keep.join(', ')}, write into its validator, ${besideText(removed, keep)}`,
  ].join('');
}

/** What a run would remove from one validator: the lines for `mongosh` once, then every operation concerned. */
function collectionText(removed: readonly [RemovedConditions, ...RemovedConditions[]]): string {
  const [first] = removed;
  const { live } = first;
  const names = [...new Set(removed.flatMap(({ conditions }) => conditions))];
  // The first operation that would remove a condition holds the most of it.
  const lost = valuesOf(
    Object.fromEntries([...removed].reverse().flatMap(({ values }) => Object.entries(values))),
    names,
  );
  const kept = Object.fromEntries(
    Object.entries(live.validator).filter(([name]) => !names.includes(name)),
  );
  const { conditions, them } = counted(names);
  const collection = removed.at(-1)?.collection ?? live.collection;
  const adds = addConditionsCommand(collection, lost);
  const accepts = acceptText(first.operation, lost);
  const removes = setValidatorCommand({ ...live, validator: kept });
  const alike = keepsAlike(removed, names);
  const replaced = [...new Set(removed.flatMap(replacedOf))];
  const replaces =
    replaced.length === 0 ? '' : `, in place of the ${replaced.join(', ')} an operation below sets`;
  return [
    `Collection ${live.collection}: the validator holds ${conditions}. The database may hold the only copy, so keep the next line. In mongosh, after the run, it adds ${them} to the validator that collection ${collection} then has${replaces}:`,
    adds,
    ...referenceNote(adds),
    `In mongosh, this line removes ${them} from this database:`,
    removes,
    ...referenceNote(removes),
    ...removed.map((entry) => operationText(entry, alike)),
    ...(isOfExtension(first)
      ? []
      : [
          ...(!alike
            ? []
            : [
                `In migration.ts, to keep ${them}, write into the validator of ${removed.length === 1 ? 'that operation' : 'each of these operations'}, ${besideText(first, names)}`,
              ]),
          `In migration.ts, to let the migration remove ${them} from every database that holds ${them} with ${names.length === 1 ? 'this value' : 'these values'}, write in the last argument of ${removed.length === 1 ? 'that operation' : 'the first operation that would remove it'}: ${accepts}`,
          ...(names.length > 1 && removed.length > 1
            ? ['The next run may still name a later one of these operations.']
            : []),
          ...(accepts.includes('$db:') ? [WRITTEN_REFERENCE_TEXT] : []),
        ]),
  ].join('\n');
}

function byCollection(
  removed: readonly RemovedConditions[],
): readonly (readonly [RemovedConditions, ...RemovedConditions[]])[] {
  const groups = new Map<string, [RemovedConditions, ...RemovedConditions[]]>();
  for (const entry of removed) {
    const group = groups.get(entry.live.collection);
    if (group === undefined) groups.set(entry.live.collection, [entry]);
    else group.push(entry);
  }
  return [...groups.values()];
}

const CHANGE_MIGRATION_TEXT = [
  "If a rule has to stay, change every operation listed above, in its migration's migration.ts. setValidation takes only a $jsonSchema, so use collMod in its place. db verify goes on warning about the rule, and fails on it with --strict. Each later migration that changes this validator has to set the rule again.",
  'If it may go, run the line that removes it from this database, or name it, with its value, in removeConditions. If migration.ts refuses the value, only that line is left.',
  'After a change, import the BSON classes the printed text uses, such as ObjectId, from @prisma/orm-mongo/bson. Then run each changed migration.ts with node, and deploy. This is safe when another database has applied the migration, because the contract it ends at stays the same. That database does not get a rule you wrote into the migration: add it there with the line that adds it.',
];

/**
 * The failure of a run whose operations would remove conditions somebody put in a validator by hand. `lead` says first what the run has changed, `rerun` to run the command again, and `started` whether the run had already started.
 */
export function removedConditionsFailure(
  removed: readonly [RemovedConditions, ...RemovedConditions[]],
  {
    lead,
    rerun,
    started,
  }: { readonly lead: string; readonly rerun: string; readonly started: boolean },
): MigrationRunnerFailure & { readonly code: 'MIGRATION.PRECHECK_FAILED' } {
  const collections = [...new Set(removed.map(({ live }) => live.collection))];
  const where = `the ${collections.length === 1 ? 'validator of collection' : 'validators of collections'} ${collections.join(', ')}`;
  const [first] = removed;
  const names = [...new Set(removed.flatMap(({ conditions }) => conditions))];
  const { conditions: what } = counted(names);
  return migrationRunnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    started
      ? `Operation ${first.operation.id} stopped: it would remove ${what}, which it does not set, from ${where}`
      : `The run stopped before its first operation: it would remove ${what}, which its migrations do not set, from ${where}`,
    {
      why: [
        lead,
        ...byCollection(removed).map(collectionText),
        ...(removed.some((entry) => !isOfExtension(entry)) ? CHANGE_MIGRATION_TEXT : []),
        ...(removed.some(isOfExtension)
          ? [
              'Only a new version of an extension can change its migration. So run the line that removes the condition from this database, and when the rule has to stay, run the line that adds it after the run.',
            ]
          : []),
        rerun,
        `${KEEP_RULE_TEXT} That does not help this run: the pending migration still sets the validator, so get it through first.`,
      ].join('\n'),
      meta: {
        ...(started ? { operationId: first.operation.id } : {}),
        removedConditions: removed.map(({ operation, migration, space, live, conditions }) => ({
          space,
          migration,
          operationId: operation.id,
          collection: live.collection,
          conditions,
        })),
      },
    },
  );
}
