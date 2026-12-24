import {
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CollModCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  type MongoMigrationPlanOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import { deepEqual } from '@internal/mongo-schema-ir';
import { KEEP_RULE_TEXT, setValidatorCommand } from './mongo-replaced-validators';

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
  /** Whether the migration belongs to an extension, so that nobody in this project can change its operations. */
  readonly ofExtension: boolean;
}

/** An operation that would remove conditions, beside the `$jsonSchema`, that the validator has now. */
export interface RemovedConditions extends MigrationOperation {
  readonly live: LiveValidator;
  readonly conditions: readonly string[];
}

export function liveValidatorOf(
  info: Readonly<Record<string, unknown>> | undefined,
): LiveValidator | undefined {
  const options = info?.['options'];
  if (typeof options !== 'object' || options === null) return undefined;
  const validator: unknown = Reflect.get(options, 'validator');
  if (typeof validator !== 'object' || validator === null) return undefined;
  return {
    collection: String(info?.['name']),
    validator: Object.fromEntries(Object.entries(validator)),
    validationLevel: Reflect.get(options, 'validationLevel') ?? 'strict',
    validationAction: Reflect.get(options, 'validationAction') ?? 'error',
  };
}

function commandsOf(operation: AnyMongoMigrationOperation) {
  return isMongoDmlOperation(operation) ? [] : operation.execute.map(({ command }) => command);
}

/** The commands of an operation that set a whole validator, or remove it. */
export function validatorCommandsOf(
  operation: AnyMongoMigrationOperation,
): readonly (CollModCommand & { readonly validator: Record<string, unknown> })[] {
  return commandsOf(operation).filter(
    (command): command is CollModCommand & { readonly validator: Record<string, unknown> } =>
      command instanceof CollModCommand && command.validator !== undefined,
  );
}

/**
 * What `entry` would remove from the validator: each condition beside the `$jsonSchema` that it does not set to the same value, unless its author accepted that with `removeOtherConditions`. A `$jsonSchema` somebody changed by hand is not found here, because the runner does not have the contract the migration starts from; `db verify` fails on it.
 */
export function conditionsRemovedBy(
  entry: MigrationOperation,
  live: LiveValidator | undefined,
): RemovedConditions | undefined {
  if (live === undefined || entry.operation.meta?.removeOtherConditions === true) return undefined;
  const commands = validatorCommandsOf(entry.operation);
  const conditions = Object.keys(live.validator).filter(
    (name) =>
      name !== '$jsonSchema' &&
      commands.some(
        ({ validator }) =>
          !Object.hasOwn(validator, name) || !deepEqual(validator[name], live.validator[name]),
      ),
  );
  return conditions.length === 0 ? undefined : { ...entry, live, conditions };
}

/**
 * What a run's operations would remove, found before the first one runs, from the validators the database has now. A validator that an operation still to run sets or removes is not judged for the operations after it, which look again before they change anything. `isDone` says whether the run will skip an operation.
 */
export async function conditionsRemovedByRun(
  entries: readonly MigrationOperation[],
  collections: readonly Readonly<Record<string, unknown>>[],
  isDone: (operation: MongoMigrationPlanOperation) => Promise<boolean>,
): Promise<readonly RemovedConditions[]> {
  const byName = new Map(
    collections.flatMap((info) => {
      const live = liveValidatorOf(info);
      return live === undefined ? [] : [[live.collection, live] as const];
    }),
  );
  const found: RemovedConditions[] = [];
  for (const entry of entries) {
    const { operation } = entry;
    if (isMongoDmlOperation(operation)) continue;
    const changesNames = operation.execute.some(
      ({ command }) =>
        command instanceof RenameCollectionCommand || command instanceof DropCollectionCommand,
    );
    const validators = validatorCommandsOf(operation);
    if (!changesNames && !validators.some(({ collection }) => byName.has(collection))) continue;
    if (await isDone(operation)) continue;
    for (const { collection } of validators) {
      const removed = conditionsRemovedBy(entry, byName.get(collection));
      if (removed !== undefined) found.push(removed);
      byName.delete(collection);
    }
    for (const { command } of operation.execute) {
      if (command instanceof DropCollectionCommand) byName.delete(command.collection);
      if (command instanceof RenameCollectionCommand) {
        const moved = byName.get(command.collection);
        byName.delete(command.collection);
        if (moved !== undefined) byName.set(command.to, moved);
      }
    }
  }
  return found;
}

function named(conditions: readonly string[]): string {
  return `${conditions.length === 1 ? 'the condition' : 'the conditions'} ${conditions.join(', ')}`;
}

function removalText({ live, conditions, operation, migration }: RemovedConditions): string {
  const without = {
    ...live,
    validator: Object.fromEntries(
      Object.entries(live.validator).filter(([name]) => !conditions.includes(name)),
    ),
  };
  const one = conditions.length === 1;
  return [
    `Collection ${live.collection}: operation ${operation.id} of migration ${migration} would remove ${named(conditions)} from its validator. The database may hold the only copy. The whole validator, as mongosh takes it:`,
    setValidatorCommand(live),
    `To remove ${one ? 'the condition' : 'the conditions'} yourself, keep that line and run in mongosh:`,
    setValidatorCommand(without),
  ].join('\n');
}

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
  const accepts = removed.some(({ ofExtension }) => !ofExtension);
  const extensions = removed.some(({ ofExtension }) => ofExtension);
  return migrationRunnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    started
      ? `Operation ${first.operation.id} stopped: it would remove a condition that no operation of it sets from ${where}`
      : `The run stopped before its first operation: it would remove conditions from ${where} that its migrations do not set`,
    {
      why: [
        ...removed.map(removalText),
        rerun,
        ...(accepts
          ? [
              "Or accept the removal in the migration: set removeOtherConditions to true on the operation in the migration's migration.ts, in the last argument of collMod or setValidation; then run that migration.ts with node; then run the command again. That changes the migration's hash, so if a database has already applied the migration, leave the file as it is and remove the condition yourself in this database.",
            ]
          : []),
        ...(extensions
          ? [
              "An extension's migration can only be changed by a new version of the extension, so remove the condition yourself.",
            ]
          : []),
        `${KEEP_RULE_TEXT} That changes the contract, so it is no way out for this run: remove the condition now, and add it again once the new contract is applied.`,
      ].join('\n'),
      meta: {
        ...(started ? { operationId: first.operation.id } : {}),
        removedConditions: removed.map(({ operation, live, conditions }) => ({
          operationId: operation.id,
          collection: live.collection,
          conditions,
        })),
      },
    },
  );
}
