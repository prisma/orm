import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import { indexLookupKey } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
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

/** An index by what MongoDB tells two indexes on the same keys apart by. It holds both when one of these differs, and refuses the second when they differ only in something else, such as `expireAfterSeconds` or `hidden`. For a partial filter and a wildcard projection, the key holds only whether the index has one: MongoDB compares what they mean, and takes `{ a: true }` and `{ a: { $eq: true } }` as the same, which the text does not show. So two that really differ count as a conflict, too, and the plan is refused, which is safer than a run that stops part way. */
function conflictKeyOf({
  keys,
  unique,
  sparse,
  partialFilterExpression,
  collation,
  wildcardProjection,
}: MongoSchemaIndex): string {
  return indexLookupKey({
    keys,
    unique,
    sparse,
    partialFilterExpression: partialFilterExpression && {},
    collation,
    wildcardProjection: wildcardProjection && {},
  });
}

/** Whether MongoDB refuses to create `declared` while `existing` is there, so that `existing` has to be dropped first: they share a name, MongoDB cannot tell them apart, or both are text indexes, of which a collection has one. */
function standsInTheWayOf(existing: MongoSchemaIndex, declared: MongoSchemaIndex): boolean {
  return (
    existing.name === declared.name ||
    conflictKeyOf(existing) === conflictKeyOf(declared) ||
    (isTextIndex(existing) && isTextIndex(declared))
  );
}

/** The live options without change stream images when the contract declares no options, the one option MongoDB can switch off: another program may read them. The others stay, and are refused, since they change what a collection does with its documents. */
function optionsToCompare(
  live: MongoSchemaCollection,
  declared: MongoSchemaCollection,
): MongoSchemaCollectionOptions | undefined {
  if (live.options === undefined || declared.options !== undefined) return live.options;
  const { capped, timeseries, collation, clusteredIndex } = live.options;
  return new MongoSchemaCollectionOptions({
    ...ifDefined('capped', capped),
    ...ifDefined('timeseries', timeseries),
    ...ifDefined('collation', collation),
    ...ifDefined('clusteredIndex', clusteredIndex),
  });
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
    ...ifDefined('options', optionsToCompare(live, declared)),
  });
}

/** The schemas with an origin that lacks what only it has: a collection, index, validator or change stream images the destination does not declare. An index that a declared one replaces stays, since the plan has to drop it. */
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
