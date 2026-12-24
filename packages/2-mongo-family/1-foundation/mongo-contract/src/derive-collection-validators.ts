import type { TypeLookups } from '@internal/framework-components/codec';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import {
  type CollectionControlPolicies,
  collectionControlPoliciesOf,
  isManaged,
} from './collection-control-policies';
import {
  type DocumentModel,
  declaredDocumentOf,
  holdsModelInsideItself,
} from './collection-documents';
import { collectionRootModelsOf, type StoredModel } from './collection-root-models';
import type { MongoContract } from './contract-types';
import {
  documentJsonSchema,
  type FieldValueSets,
  type JsonSchemaSources,
} from './derive-json-schema';
import { MongoValidator } from './ir/mongo-validator';
import { allMongoModelsOf } from './mongo-models';

export type CollectionModel = DocumentModel & StoredModel;

export interface CollectionValidatorsInput extends JsonSchemaSources {
  readonly models: Record<string, CollectionModel>;
  readonly controlPolicies: CollectionControlPolicies;
}

function managedRootModelsOf({
  models,
  controlPolicies,
}: CollectionValidatorsInput): readonly (readonly [string, readonly string[]])[] {
  return Object.entries(collectionRootModelsOf(models)).filter(([collection]) =>
    isManaged(collection, controlPolicies),
  );
}

function validatorOf(
  rootModels: readonly string[],
  { models, ...sources }: CollectionValidatorsInput,
): MongoValidator {
  const schemas = rootModels.map((name) =>
    documentJsonSchema(declaredDocumentOf(models, name), sources),
  );
  const [only, ...others] = schemas;
  assertDefined(only, 'A collection with a validator has a root model');
  return new MongoValidator({
    jsonSchema: others.length === 0 ? only : { bsonType: 'object', anyOf: schemas },
    validationLevel: 'strict',
    validationAction: 'error',
  });
}

/**
 * The validator of each managed collection that stores a root model, keyed by collection name. A collection under another control policy holds documents Prisma does not own the shape of, so it gets none. A root model with variants gets one polymorphic schema covering every variant. A collection that stores several root models accepts a document of any of them: its schema has one `anyOf` branch per root model.
 *
 * Throws an `InvariantError` for a model embedded inside itself, which only a contract stored by 8.0.1 can hold. For a built or stored contract, use {@link collectionValidatorsOf}.
 */
export function deriveCollectionValidators(
  input: CollectionValidatorsInput,
): Record<string, MongoValidator> {
  return Object.fromEntries(
    managedRootModelsOf(input).map(([collection, rootModels]) => [
      collection,
      validatorOf(rootModels, input),
    ]),
  );
}

function valueSetsOf(storage: MongoContract['storage']): FieldValueSets {
  return Object.assign(
    {},
    ...Object.values(storage.namespaces).map((namespace) =>
      blindCast<
        FieldValueSets,
        'the valueSet entries of a validated MongoDB contract are value sets'
      >(namespace.entries['valueSet'] ?? {}),
    ),
  );
}

/**
 * The validator each managed collection of `contract` gets when it has one, keyed by collection name, also for a contract that holds none, such as one read from a Prisma 6 schema.
 *
 * A contract stored by 8.0.1 may embed a model inside itself. The contract builder now refuses that, so there is no newer validator for such a collection, and it keeps the one the contract holds. Every other validator is worked out from the contract's models, so it may differ from the one the contract holds; compare the two without regard to the order of their `oneOf` and `anyOf` branches.
 */
export function collectionValidatorsOf(
  contract: MongoContract,
  lookups: TypeLookups,
): Readonly<Record<string, MongoValidator>> {
  const input: CollectionValidatorsInput = {
    models: allMongoModelsOf(contract.domain),
    lookups,
    storage: contract.storage,
    valueSets: valueSetsOf(contract.storage),
    controlPolicies: collectionControlPoliciesOf(contract),
  };
  const collections = new Map(
    Object.values(contract.storage.namespaces).flatMap((namespace) =>
      Object.entries(namespace.entries.collection ?? {}),
    ),
  );
  return Object.fromEntries(
    managedRootModelsOf(input).flatMap(([name, rootModels]) => {
      const validator = rootModels.some((model) => holdsModelInsideItself(input.models, model))
        ? collections.get(name)?.validator
        : validatorOf(rootModels, input);
      return validator === undefined ? [] : [[name, validator] as const];
    }),
  );
}
