import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import {
  MongoSchemaCollection,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import type { CollectionPlanSchemas } from './mongo-collection-plan';

/** Whether a plan under `policy` only adds, as `db init`'s does, and so leaves alone what only the database has. */
export function onlyAdds(policy: MigrationOperationPolicy): boolean {
  return !(['widening', 'destructive'] as const).some((operationClass) =>
    policy.allowedOperationClasses.includes(operationClass),
  );
}

/** The validator without its conditions beside the `$jsonSchema`, or `undefined` when it holds nothing else and the contract declares none. */
function declaredPartOf(
  live: MongoSchemaValidator | undefined,
  declared: MongoSchemaValidator | undefined,
): MongoSchemaValidator | undefined {
  if (live?.otherConditions === undefined) return live;
  if (declared === undefined && Object.keys(live.jsonSchema).length === 0) return undefined;
  const { jsonSchema, validationLevel, validationAction } = live;
  return new MongoSchemaValidator({ jsonSchema, validationLevel, validationAction });
}

/** The schemas with an origin that lacks the conditions of a validator that only it has. */
export function withoutUndeclaredObjects(schemas: CollectionPlanSchemas): CollectionPlanSchemas {
  return {
    ...schemas,
    origin: new MongoSchemaIR(
      schemas.origin.collections.map(
        (live) =>
          new MongoSchemaCollection({
            name: live.name,
            indexes: live.indexes,
            ...ifDefined(
              'validator',
              declaredPartOf(live.validator, schemas.destination.collection(live.name)?.validator),
            ),
            ...ifDefined('options', live.options),
          }),
      ),
      { fromDatabase: schemas.origin.fromDatabase },
    ),
  };
}
