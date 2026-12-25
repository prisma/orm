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
import { mongoshText } from '@internal/mongo-value/extended-json';
import {
  addConditionsCommand,
  KEEP_RULE_TEXT,
  setValidatorCommand,
} from './mongo-replaced-validators';

type CollectionInfo = Readonly<Record<string, unknown>>;

/** A validator as `listCollections` reports it. */
export interface LiveValidator {
  /** The name the collection has in the database now, which an operation still to run may change. */
  readonly collection: string;
  readonly validator: Readonly<Record<string, unknown>>;
  readonly validationLevel: unknown;
  readonly validationAction: unknown;
}

/** An operation of a migration on disk. `db update` and `db init` plan theirs from the contract and print what they remove, so they stop at no condition. */
export interface MigrationOperation {
  readonly operation: AnyMongoMigrationOperation;
  readonly migration: string;
  readonly space: string;
}

/** An operation that would remove conditions, beside the `$jsonSchema`, that a validator has now. */
export interface RemovedConditions extends MigrationOperation {
  /** The name the operation has for the collection. */
  readonly collection: string;
  readonly live: LiveValidator;
  readonly conditions: readonly string[];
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

/** Whether an operation sets a whole validator, or removes one. */
export function setsValidator(operation: AnyMongoMigrationOperation): boolean {
  return commandsOf(operation).some(
    (command) => command instanceof CollModCommand && command.validator !== undefined,
  );
}

function moveKey<T>(map: Map<string, T>, from: string, to: string): void {
  const value = map.get(from);
  map.delete(from);
  if (value !== undefined) map.set(to, value);
}

/**
 * The validators of a run's collections, while its operations are gone through in order. It knows each collection by the name it has after the operations so far.
 */
export class ValidatorsOfRun {
  /** What the database reports now. */
  private readonly collections: Map<string, CollectionInfo>;
  /** The validators in the database that no operation gone through replaces. */
  private readonly live = new Map<string, LiveValidator>();
  /** The validators the operations so far set. They are in `ops.json`, so a condition of one is not lost when a later operation drops it. */
  private readonly setByRun = new Map<string, Readonly<Record<string, unknown>>[]>();

  constructor(collections: readonly CollectionInfo[]) {
    this.collections = new Map(collections.map((info) => [String(info['name']), info]));
    for (const [name, info] of this.collections) {
      const validator = liveValidatorOf(info);
      if (validator !== undefined) this.live.set(name, validator);
    }
  }

  /** The collections as `listCollections` would report them after the renames and drops so far. */
  listing(): readonly CollectionInfo[] {
    return [...this.collections].map(([name, info]) => ({ ...info, name }));
  }

  /** Goes through an operation whose result the database already holds. */
  passDone(operation: AnyMongoMigrationOperation): void {
    for (const command of commandsOf(operation)) this.recordSet(command);
  }

  /**
   * Goes through an operation that is still to run, and gives what it would remove: each condition beside the `$jsonSchema` that somebody added by hand, that the operation does not set to the same value, and that its author did not name in `removeConditions`. A `$jsonSchema` somebody changed by hand is not found here, because the runner does not have the contract the migration starts from; `db verify` fails on it.
   */
  passPending(entry: MigrationOperation): readonly RemovedConditions[] {
    const removed: RemovedConditions[] = [];
    for (const command of commandsOf(entry.operation)) {
      if (command instanceof CollModCommand && command.validator !== undefined) {
        const { collection, validator } = command;
        const live = this.live.get(collection);
        const conditions = this.conditionsLost(entry, collection, validator);
        if (live !== undefined && conditions.length > 0) {
          removed.push({ ...entry, collection, live, conditions });
        }
        this.live.delete(collection);
      }
      if (command instanceof DropCollectionCommand) {
        this.collections.delete(command.collection);
        this.live.delete(command.collection);
      }
      if (command instanceof RenameCollectionCommand) {
        moveKey(this.collections, command.collection, command.to);
        moveKey(this.live, command.collection, command.to);
      }
      this.recordSet(command);
    }
    return removed;
  }

  private conditionsLost(
    { operation }: MigrationOperation,
    collection: string,
    next: Readonly<Record<string, unknown>>,
  ): readonly string[] {
    const accepted = operation.meta?.removeConditions ?? [];
    const known = [next, ...(this.setByRun.get(collection) ?? [])];
    return Object.entries(this.live.get(collection)?.validator ?? {}).flatMap(([name, value]) =>
      name === '$jsonSchema' ||
      accepted.includes(name) ||
      known.some((validator) => Object.hasOwn(validator, name) && deepEqual(validator[name], value))
        ? []
        : [name],
    );
  }

  private recordSet(command: unknown): void {
    if (command instanceof CollModCommand || command instanceof CreateCollectionCommand) {
      const { collection, validator } = command;
      if (validator === undefined) return;
      this.setByRun.set(collection, [...(this.setByRun.get(collection) ?? []), validator]);
    }
    if (command instanceof DropCollectionCommand) this.setByRun.delete(command.collection);
    if (command instanceof RenameCollectionCommand) {
      moveKey(this.setByRun, command.collection, command.to);
    }
  }
}

/**
 * What a run's operations would remove, found before the first one runs, from the validators the database has now. `isDone` says whether the run will skip an operation, given the collections as they will be at its turn.
 */
export async function conditionsRemovedByRun(
  entries: readonly MigrationOperation[],
  collections: readonly CollectionInfo[],
  isDone: (
    operation: MongoMigrationPlanOperation,
    listing: readonly CollectionInfo[],
  ) => Promise<boolean>,
): Promise<readonly RemovedConditions[]> {
  const validators = new ValidatorsOfRun(collections);
  const found: RemovedConditions[] = [];
  for (const entry of entries) {
    const { operation } = entry;
    if (isMongoDmlOperation(operation)) continue;
    if (await isDone(operation, validators.listing())) validators.passDone(operation);
    else found.push(...validators.passPending(entry));
  }
  return found;
}

const isOfExtension = ({ space }: MigrationOperation) => space !== APP_SPACE_ID;

function counted(names: readonly string[]) {
  return names.length === 1
    ? { conditions: `the condition ${names[0]}`, them: 'it' }
    : { conditions: `the conditions ${names.join(', ')}`, them: 'them' };
}

function removalText(removed: RemovedConditions): string {
  const { live, collection, conditions, operation, migration } = removed;
  const added = Object.fromEntries(conditions.map((name) => [name, live.validator[name]]));
  const kept = Object.fromEntries(
    Object.entries(live.validator).filter(([name]) => !conditions.includes(name)),
  );
  const { conditions: named, them } = counted(conditions);
  const owner = isOfExtension(removed)
    ? `migration ${migration} of extension ${JSON.stringify(removed.space)}`
    : `migration ${migration}`;
  return [
    `Collection ${live.collection}: operation ${operation.id} of ${owner} would remove ${named} from its validator. The database may hold the only copy, so keep this line. In mongosh it adds ${them} to the validator that collection ${collection} has at that time:`,
    addConditionsCommand(collection, added),
    `This line removes ${them} from this database:`,
    setValidatorCommand({ ...live, validator: kept }),
    ...(isOfExtension(removed)
      ? []
      : [
          `To keep ${them}, write into the validator of the operation, beside $jsonSchema: ${mongoshText(added).slice(1, -1)}`,
          `To let the migration remove ${them} from every database, add to the last argument of the operation: removeConditions: ${JSON.stringify(conditions)}`,
        ]),
  ].join('\n');
}

const CHANGE_MIGRATION_TEXT = [
  'If a rule has to stay, change the operation in the migration\'s migration.ts as given above, and leave its own $jsonSchema as it is. In TypeScript, write ObjectId("…") as new ObjectId("…") and ISODate("…") as new Date("…"); @prisma/orm-mongo/bson exports the BSON classes. setValidation takes only a $jsonSchema, so use collMod in its place. db verify goes on warning about the rule, and fails on it with --strict. Each later migration that changes this validator has to set the rule again.',
  'If it may go, run the line that removes it from this database, or name it in removeConditions.',
  'After a change, run that migration.ts with node, and deploy it. This is safe when another database has applied the migration, because the contract it ends at stays the same. That database does not get a rule you wrote into the migration: add it there with the line that adds it.',
];

/**
 * The failure of a run whose operations would remove conditions somebody put in a validator by hand. `rerun` is the sentence that says to run the command again, and `started` whether the run had already started.
 */
export function removedConditionsFailure(
  removed: readonly [RemovedConditions, ...RemovedConditions[]],
  { rerun, started }: { readonly rerun: string; readonly started: boolean },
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
        ...removed.map(removalText),
        ...(removed.some((entry) => !isOfExtension(entry)) ? CHANGE_MIGRATION_TEXT : []),
        ...(removed.some(isOfExtension)
          ? [
              'Only a new version of an extension can change its migration. So run the line that removes the condition from this database, and when the rule has to stay, run the line that adds it after the run.',
            ]
          : []),
        rerun,
        KEEP_RULE_TEXT,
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
