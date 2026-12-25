import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import { indexLookupKey } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  type MongoSchemaIndex,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import type { CollectionPlanSchemas } from './mongo-collection-plan';

/** Whether a plan under `policy` only adds, as `db init`'s does, and so leaves alone what only the database has. */
export function onlyAdds(policy: MigrationOperationPolicy): boolean {
  return !(['widening', 'destructive'] as const).some((operationClass) =>
    policy.allowedOperationClasses.includes(operationClass),
  );
}

function isSameIndex(a: MongoSchemaIndex, b: MongoSchemaIndex): boolean {
  return a.name === b.name && indexLookupKey(a) === indexLookupKey(b);
}

function isTextIndex(index: MongoSchemaIndex): boolean {
  return index.keys.some(({ direction }) => direction === 'text');
}

/** Whether MongoDB can refuse to create `declared` while `existing` is there, so that `existing` has to be dropped first: they share a name or keys, or are both text indexes, of which a collection has one. */
function standsInTheWayOf(existing: MongoSchemaIndex, declared: MongoSchemaIndex): boolean {
  return (
    existing.name === declared.name ||
    indexLookupKey({ keys: existing.keys }) === indexLookupKey({ keys: declared.keys }) ||
    (isTextIndex(existing) && isTextIndex(declared))
  );
}

function declaredPartOf(
  live: MongoSchemaCollection,
  declared: MongoSchemaCollection,
): MongoSchemaCollection {
  const missing = declared.indexes.filter(
    (index) => !live.indexes.some((each) => isSameIndex(each, index)),
  );
  return new MongoSchemaCollection({
    name: live.name,
    indexes: live.indexes.filter(
      (index) =>
        declared.indexes.some((each) => isSameIndex(index, each)) ||
        missing.some((each) => standsInTheWayOf(index, each)),
    ),
    ...ifDefined('validator', declared.validator === undefined ? undefined : live.validator),
    ...ifDefined('options', live.options),
  });
}

/** The schemas with an origin that lacks what only it has: a collection, index or validator the destination does not declare. An index that a declared one replaces stays, since the plan has to drop it. */
export function withoutUndeclaredObjects(schemas: CollectionPlanSchemas): CollectionPlanSchemas {
  return {
    ...schemas,
    origin: new MongoSchemaIR(
      schemas.origin.collections.flatMap((live) => {
        const declared = schemas.destination.collection(live.name);
        return declared === undefined ? [] : [declaredPartOf(live, declared)];
      }),
      { fromDatabase: schemas.origin.fromDatabase },
    ),
  };
}
