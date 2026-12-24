import type { Contract } from '@internal/contract/types';
import { contractToMongoSchemaIR } from '@internal/family-mongo/control';
import { canonicalize, type MongoContract } from '@internal/mongo-contract';
import {
  type MongoSchemaCollection,
  type MongoSchemaIR,
  type MongoSchemaValidator,
  validatorDocumentOf,
} from '@internal/mongo-schema-ir';
import { mongoshText } from '@internal/mongo-value/extended-json';
import { blindCast } from '@internal/utils/casts';
import type { MongoPlannerConflict } from './mongo-planner-conflict';

/** How to keep a rule that a contract cannot hold. */
export const KEEP_RULE_TEXT =
  'A contract cannot hold a rule of your own. To keep one, give the collection another control policy than "managed", which only a contract written in TypeScript can do; Prisma then no longer changes its validator.';

/** The names of the conditions a validator has beside its `$jsonSchema`, in words, or `undefined` when it has none. */
export function otherConditionsText(
  validator: MongoSchemaValidator | undefined,
): string | undefined {
  if (validator?.otherConditions === undefined) return undefined;
  const names = Object.keys(validator.otherConditions);
  return `${names.length === 1 ? 'a condition' : 'conditions'} the contract does not have: ${names.join(', ')}`;
}

/** The command that gives a collection a whole validator, as `mongosh` takes it, on one line. */
export function setValidatorCommand(input: {
  readonly collection: string;
  readonly validator: Readonly<Record<string, unknown>>;
  readonly validationLevel: unknown;
  readonly validationAction: unknown;
}): string {
  return `db.runCommand(${mongoshText({
    collMod: input.collection,
    validator: input.validator,
    validationLevel: input.validationLevel,
    validationAction: input.validationAction,
  })})`;
}

/**
 * The warning for a validator the plan replaces or removes although part of it is in no contract Prisma has: a condition beside the `$jsonSchema`, or a `$jsonSchema` that is neither the destination's nor that of the contract the database is at. Somebody wrote that part by hand and may have no other copy, so the warning holds the whole validator.
 */
export function replacedValidatorWarning(
  collection: string,
  origin: MongoSchemaCollection | undefined,
  knownValidators: readonly (MongoSchemaValidator | undefined)[],
): MongoPlannerConflict | undefined {
  const validator = origin?.validator;
  if (validator === undefined) return undefined;
  const { jsonSchema } = validator;
  const schemaIsKnown =
    jsonSchema === undefined ||
    knownValidators.some(
      (known) =>
        known?.jsonSchema !== undefined &&
        canonicalize(known.jsonSchema) === canonicalize(jsonSchema),
    );
  const conditions = otherConditionsText(validator);
  if (schemaIsKnown && conditions === undefined) return undefined;
  const removed = [
    ...(schemaIsKnown ? [] : ['a $jsonSchema that is in no contract Prisma can read']),
    ...(conditions === undefined ? [] : [conditions]),
  ].join(', and ');
  return {
    kind: 'MIGRATION.VALIDATOR_CONDITION_REMOVED',
    summary: `The validator change of collection ${JSON.stringify(collection)} removes ${removed}`,
    why: [
      'The database may hold the only copy. In mongosh, this command sets the whole validator as it was before the change:',
      setValidatorCommand({
        collection,
        validator: validatorDocumentOf(validator),
        validationLevel: validator.validationLevel,
        validationAction: validator.validationAction,
      }),
      KEEP_RULE_TEXT,
    ].join('\n'),
  };
}

/** The collections of the contract a plan starts from, under the names its collection renames give them. */
export function originContractCollections(
  fromContract: Contract | null,
  renames: ReadonlyMap<string, string>,
): ReadonlyMap<string, MongoSchemaCollection> {
  if (fromContract === null) return new Map();
  const schema: MongoSchemaIR = contractToMongoSchemaIR(
    blindCast<MongoContract, 'the planner of the mongo target starts from a Mongo contract'>(
      fromContract,
    ),
  );
  return new Map(
    schema.collections.map((collection) => [
      renames.get(collection.name) ?? collection.name,
      collection,
    ]),
  );
}
