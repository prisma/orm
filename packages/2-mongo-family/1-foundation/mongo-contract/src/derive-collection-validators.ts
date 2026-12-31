import { assertDefined } from '@internal/utils/assertions';
import { type CollectionControlPolicies, isManaged } from './collection-control-policies';
import {
  type DocumentModel,
  declaredDocumentShapeOf,
  withoutModelInsideItself,
} from './collection-document-shapes';
import { collectionRootModelsOf, type StoredModel } from './collection-root-models';
import { documentJsonSchema, type JsonSchemaSources } from './derive-json-schema';
import { MongoValidator } from './ir/mongo-validator';

export type CollectionModel = DocumentModel & StoredModel;

export interface CollectionValidatorsInput extends JsonSchemaSources {
  readonly models: Record<string, CollectionModel>;
  readonly controlPolicies: CollectionControlPolicies;
}

function validatorOf(
  rootModels: readonly string[],
  { models, ...sources }: CollectionValidatorsInput,
): MongoValidator {
  const schemas = rootModels.map((name) =>
    documentJsonSchema(withoutModelInsideItself(declaredDocumentShapeOf(models, name)), sources),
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
 * Throws an `InvariantError` for a model embedded inside itself, which only a contract stored by 8.0.1 can hold.
 */
export function deriveCollectionValidators(
  input: CollectionValidatorsInput,
): Record<string, MongoValidator> {
  return Object.fromEntries(
    Object.entries(collectionRootModelsOf(input.models))
      .filter(([collection]) => isManaged(collection, input.controlPolicies))
      .map(([collection, rootModels]) => [collection, validatorOf(rootModels, input)]),
  );
}
