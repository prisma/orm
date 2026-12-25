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
  "A contract cannot hold a rule of your own. To keep one for good, set controlPolicy: 'external' on the model, which a contract written in TypeScript can do and a Prisma schema cannot, emit it, and plan a migration. From then on Prisma sets neither the validator nor the indexes of that collection, and db verify accepts the rule. The $jsonSchema Prisma set before stays, so MongoDB refuses a field you add to the model later until you take that $jsonSchema out of the validator by hand: the error reference says how, under MIGRATION.PRECHECK_FAILED. A new database gets the rule, and the indexes, only when you add them there.";

const SPLIT_REFERENCE_TEXT =
  'A reference to a collection with a dot in its name, such as "$ref":"fs.files", is read as "$ref":"files" with "$db":"fs", so if that is what was written,';

/** What to say when a text for `migration.ts` holds such a reference. An operation that sets the wrong form would change the rule, and Prisma would not see it. */
export const WRITTEN_REFERENCE_TEXT = `The texts for migration.ts hold a reference with $db. ${SPLIT_REFERENCE_TEXT} correct it in what you write into a validator. In removeConditions both forms count.`;

/** What to say beside a line for `mongosh` that holds a reference with `$db`: the driver reads `{ $ref: 'fs.files' }` as `{ $ref: 'files', $db: 'fs' }`, so the line may not hold what somebody wrote. */
export function referenceNote(line: string): readonly string[] {
  return line.includes('"$db":')
    ? [`It holds a reference with $db. ${SPLIT_REFERENCE_TEXT} correct the line before you use it.`]
    : [];
}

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

/** The command that adds conditions to whatever validator a collection has, as `mongosh` takes it, on one line. It keeps the validation level and action. */
export function addConditionsCommand(
  collection: string,
  conditions: Readonly<Record<string, unknown>>,
): string {
  const present = `...db.getCollectionInfos(${mongoshText({ name: collection })})[0].options.validator`;
  return `db.runCommand({"collMod":${mongoshText(collection)},"validator":{${present},${mongoshText(conditions).slice(1, -1)}}})`;
}

/**
 * The warning for a validator the plan replaces or removes although part of it is in no contract Prisma has: a condition beside the `$jsonSchema`, or a `$jsonSchema` that is neither the destination's nor that of the contract the database is at. Somebody wrote that part by hand and may have no other copy, so the warning holds the whole validator.
 */
export function replacedValidatorWarning(
  collection: string,
  origin: MongoSchemaCollection | undefined,
  knownValidators: readonly (MongoSchemaValidator | undefined)[],
  /** The collection's name before the plan renames it. */
  renamedFrom: string | undefined,
): MongoPlannerConflict | undefined {
  const validator = origin?.validator;
  if (validator === undefined) return undefined;
  const { jsonSchema } = validator;
  const schemaIsKnown =
    Object.keys(jsonSchema).length === 0 ||
    knownValidators.some(
      (known) => known !== undefined && canonicalize(known.jsonSchema) === canonicalize(jsonSchema),
    );
  const conditions = otherConditionsText(validator);
  if (schemaIsKnown && conditions === undefined) return undefined;
  const removed = [
    ...(schemaIsKnown ? [] : ['a $jsonSchema that is in no contract Prisma can read']),
    ...(conditions === undefined ? [] : [conditions]),
  ].join(', and ');
  const whole = setValidatorCommand({
    collection,
    validator: validatorDocumentOf(validator),
    validationLevel: validator.validationLevel,
    validationAction: validator.validationAction,
  });
  return {
    kind: 'MIGRATION.VALIDATOR_CONDITION_REMOVED',
    summary: `The validator change of collection ${JSON.stringify(collection)} removes ${removed}`,
    why: [
      'The database may hold the only copy. In mongosh, this line sets the whole validator as it was before the change, so MongoDB again refuses what its $jsonSchema does not allow:',
      whole,
      ...referenceNote(whole),
      ...(validator.otherConditions === undefined
        ? []
        : [
            'This line adds only what stood beside the $jsonSchema, to the validator the collection has at that time:',
            addConditionsCommand(collection, validator.otherConditions),
          ]),
      ...(renamedFrom === undefined
        ? []
        : [`Until the change renames it, the collection is ${JSON.stringify(renamedFrom)}.`]),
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
