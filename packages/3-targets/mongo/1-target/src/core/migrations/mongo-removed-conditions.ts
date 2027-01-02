import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  CollModCommand,
  CreateCollectionCommand,
  DropCollectionCommand,
  type MongoMigrationPlanOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import { deepEqual } from '@internal/mongo-schema-ir';
import { mongoshText } from '@internal/mongo-value/bson-text';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import { sourceOnOneLine } from './op-factory-call';

/** Conditions of a validator, by name, such as `{ $expr: … }`. */
type Conditions = Readonly<Record<string, unknown>>;

/** What an operation would remove from the validator a collection has now. */
interface RemovedConditions {
  readonly collection: string;
  readonly conditions: Conditions;
  /** What `collMod` needs to set the validator as it is now, but without `conditions`. */
  readonly kept: Conditions;
  /** The names of those the operation sets to another value. */
  readonly replaced: readonly string[];
}

/** The names of the conditions a validator has beside its `$jsonSchema`, in words, or `undefined` when it has none. */
export function otherConditionsText(conditions: Conditions | undefined): string | undefined {
  if (conditions === undefined) return undefined;
  const names = Object.keys(conditions);
  return `${names.length === 1 ? 'a condition' : 'conditions'} the contract does not have: ${names.join(', ')}`;
}

/** The line for `mongosh` that adds conditions to whatever validator the collection has at that time. Without `bsonRegExp`, `mongosh` reads a regular expression without its option `x`, and the line would change a condition that is there. */
function addConditionsCommand(collection: string, conditions: Conditions): string {
  const present = `...db.getCollectionInfos(${mongoshText({ name: collection })},{"bsonRegExp":true})[0].options.validator`;
  return `db.runCommand({"collMod":${mongoshText(collection)},"validator":{${present},${mongoshText(conditions).slice(1, -1)}}})`;
}

/** The warning of a plan that removes conditions somebody added to a validator by hand. */
export function removedConditionsWarning(
  collection: string,
  conditions: Conditions,
): MongoPlannerConflict {
  return {
    kind: 'MIGRATION.VALIDATOR_CONDITION_REMOVED',
    summary: `The validator change of collection ${JSON.stringify(collection)} removes ${otherConditionsText(conditions)}`,
    why: [
      'The database may hold the only copy. After the change, this line for mongosh puts back what it removed:',
      addConditionsCommand(collection, conditions),
    ].join('\n'),
  };
}

function validatorOf(
  collections: readonly Conditions[],
  collection: string,
): { readonly conditions: Conditions; readonly options: object } {
  const options = collections.find(({ name }) => name === collection)?.['options'] ?? {};
  const validator: object = Reflect.get(options, 'validator') ?? {};
  return { conditions: Object.fromEntries(Object.entries(validator)), options };
}

function without(conditions: Conditions, names: readonly string[]): Conditions {
  return Object.fromEntries(Object.entries(conditions).filter(([name]) => !names.includes(name)));
}

function holds(conditions: Conditions | undefined, name: string, value: unknown): boolean {
  return (
    conditions !== undefined &&
    Object.hasOwn(conditions, name) &&
    deepEqual(conditions[name], value)
  );
}

/**
 * Finds the conditions beside a validator's `$jsonSchema` that an operation would remove, and leaves out those this run added itself. Without that, a new database could not pass a history that sets a condition and later drops it. A condition that an earlier run added counts as added by hand, because nothing in the database tells the two apart.
 */
export class HandWrittenConditions {
  /** What this run added to the validator of each collection that did not hold it before. */
  private readonly added = new Map<string, Conditions>();

  /** `collections` is what `listCollections` reports now. */
  removedBy(
    operation: MongoMigrationPlanOperation,
    collections: readonly Conditions[],
  ): RemovedConditions | undefined {
    for (const { command } of operation.execute) {
      if (!(command instanceof CollModCommand) || command.validator === undefined) continue;
      const { collection, validator } = command;
      const live = validatorOf(collections, collection);
      const names = Object.entries(live.conditions).flatMap(([name, value]) =>
        name === '$jsonSchema' ||
        holds(validator, name, value) ||
        holds(this.added.get(collection), name, value)
          ? []
          : [name],
      );
      if (names.length === 0) continue;
      return {
        collection,
        conditions: Object.fromEntries(names.map((name) => [name, live.conditions[name]])),
        kept: {
          validator: without(live.conditions, names),
          validationLevel: Reflect.get(live.options, 'validationLevel'),
          validationAction: Reflect.get(live.options, 'validationAction'),
        },
        replaced: names.filter((name) => Object.hasOwn(validator, name)),
      };
    }
    return undefined;
  }

  /** Notes what an operation that is about to run adds to the validators in `collections`. */
  follow(operation: MongoMigrationPlanOperation, collections: readonly Conditions[]): void {
    for (const { command } of operation.execute) {
      if (command instanceof CollModCommand || command instanceof CreateCollectionCommand) {
        const { collection, validator } = command;
        if (validator === undefined) continue;
        const live = validatorOf(collections, collection).conditions;
        const before = this.added.get(collection);
        const byHand = Object.entries(validator).flatMap(([name, value]) =>
          holds(live, name, value) && !holds(before, name, value) ? [name] : [],
        );
        this.added.set(collection, without(validator, byHand));
      }
      if (command instanceof DropCollectionCommand) this.added.delete(command.collection);
      if (command instanceof RenameCollectionCommand) {
        const moved = this.added.get(command.collection);
        this.added.delete(command.collection);
        if (moved !== undefined) this.added.set(command.to, moved);
      }
    }
  }
}

/** Why an operation would remove the conditions `names`: it does not set them, or sets `replaced` to another value. */
function removalText(names: readonly string[], replaced: readonly string[]): string {
  if (replaced.length === 0) return 'which it does not set';
  return replaced.length === names.length
    ? 'which it sets to another value'
    : `of which it sets ${replaced.join(', ')} to another value`;
}

/** The failure of an operation that would remove conditions somebody added by hand. `rerun` says to run the command again. */
export function removedConditionsFailure(
  { collection, conditions, kept, replaced }: RemovedConditions,
  {
    operation,
    space,
    dirName,
    rerun,
  }: {
    readonly operation: MongoMigrationPlanOperation;
    readonly space: string;
    readonly dirName: string;
    readonly rerun: string;
  },
): MigrationRunnerFailure & { readonly code: 'MIGRATION.PRECHECK_FAILED' } {
  const names = Object.keys(conditions);
  const one = names.length === 1;
  const them = one ? 'it' : 'them';
  const stays = `If ${one ? 'it has' : 'they have'} to stay,`;
  const beside = without(conditions, replaced);
  const keep =
    space !== APP_SPACE_ID
      ? [
          replaced.length === 0
            ? `${stays} run the line that removes ${them}, and after the run the line that adds ${them}.`
            : `${stays} run the line that removes ${them}, and add ${them} by hand after the run. The operation sets ${replaced.join(', ')} to another value, and the line that adds ${them} would replace that value. So don't run that line. Set the validator with collMod, with both values of ${replaced.join(', ')} in a $and.`,
          "The migration comes from an extension, so it can't be changed in this project.",
        ]
      : [
          `${stays} change the validator of this operation in the migration's migration.ts. setValidation takes only a $jsonSchema, so replace it with collMod.`,
          ...(Object.keys(beside).length === 0
            ? []
            : [`Write beside the $jsonSchema: ${sourceOnOneLine(beside).slice(2, -2)}`]),
          ...replaced.map(
            (name) =>
              `The operation sets ${name} to another value, and a validator holds each name only once. So write both values into a $and in place of its ${name}, and also run the line that removes ${them} from this database. The value in the database: ${sourceOnOneLine(conditions[name])}`,
          ),
          'Import BSON classes such as ObjectId from @prisma/orm-mongo/bson. Then run that migration.ts with node. Each later migration that changes this validator has to set the same again.',
          replaced.length === 0
            ? `A database that has already applied this migration stays without ${them}. Run the line that adds ${them} there, too.`
            : "A database that has already applied this migration doesn't get the change. Set the same validator there by hand.",
        ];
  return migrationRunnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${operation.id} stopped: it would remove the ${one ? 'condition' : 'conditions'} ${names.join(', ')}, ${removalText(names, replaced)}, from the validator of collection ${collection}`,
    {
      why: [
        `Somebody added ${them} by hand or in an earlier migration, and the database may hold the only copy. So first save this line for mongosh, which adds ${them} to the validator that the collection has at that time:`,
        addConditionsCommand(collection, conditions),
        `If ${one ? 'it' : 'they'} may go, run this line in mongosh, which removes ${them} from this database:`,
        `db.runCommand(${mongoshText({ collMod: collection, ...kept })})`,
        ...keep,
        'This operation did not change the validator.',
        rerun,
      ].join('\n'),
      meta: {
        operationId: operation.id,
        removedConditions: { space, migration: dirName, collection, conditions: names },
      },
    },
  );
}
