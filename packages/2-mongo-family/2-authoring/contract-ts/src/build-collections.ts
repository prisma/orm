import type { TypeLookups } from '@internal/framework-components/codec';
import {
  type ApplyScopeResult,
  applyPolymorphicScopeToMongoIndex,
  DOCUMENT_ID,
  defaultMongoIndexName,
  indexLookupKey,
  type MongoCollectionInput,
  MongoCollectionOptions,
  type MongoCollectionOptionsAuthoringInput,
  type MongoCollectionOptionsInput,
  MongoIndex,
  type MongoIndexInput,
  type MongoIndexLookupInput,
  type PolymorphicIndexScope,
} from '@internal/mongo-contract';
import { bsonTypesOfCodec } from '@internal/mongo-contract/data-type';
import type { MongoCollation } from '@internal/mongo-value';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { storedFieldNameIn } from './build-models';
import type { BuildRefusal, IndexKey, IndexPathObstacle, IndexShapeRule } from './build-refusals';
import type { ContractDefinition, IndexNode, ModelNode } from './contract-definition';
import {
  type IndexPathPart,
  type IndexPathScope,
  indexPathScopeOf,
  isWildcardKey,
  pathOfIndexKey,
  resolveIndexPath,
  storedIndexKey,
} from './index-paths';
import { defineOwn, ownEntry } from './own-keys';

/** The name MongoDB gives the index when it is created without one, from its stored keys. */
export function defaultIndexNameOf(
  index: IndexNode,
  modelName: string,
  scope: IndexPathScope,
): string {
  return defaultMongoIndexName(storageKeysOf(index, modelName, scope));
}

function storageKeysOf(index: IndexNode, modelName: string, scope: IndexPathScope) {
  return Object.entries(index.fields).map(([field, direction]) => ({
    field: storedIndexKey(field, modelName, scope),
    direction,
  }));
}

/** The index as its refusals show it: as written, without a name that is only the default. */
export function indexSignature(index: IndexNode, modelName: string, scope: IndexPathScope): string {
  const name = index.options?.name;
  if (name === undefined || name !== defaultIndexNameOf(index, modelName, scope)) {
    return canonicalStringify(index);
  }
  const { name: _, ...options } = index.options ?? {};
  return canonicalStringify(
    Object.keys(options).length === 0 ? { fields: index.fields } : { ...index, options },
  );
}

function toStorageIndex(index: IndexNode, modelName: string, scope: IndexPathScope): MongoIndex {
  if (index.options?.name === undefined) {
    throw new InvariantError(
      `An index on ${Object.keys(index.fields).join(', ')} reached the MongoDB contract builder without a name. Call nameIndexes on the definition before building it.`,
    );
  }
  const input: Record<string, unknown> = { keys: storageKeysOf(index, modelName, scope) };
  if (index.options) {
    for (const [key, value] of Object.entries(index.options)) {
      if (value !== undefined) {
        input[key] = value;
      }
    }
  }
  return new MongoIndex(
    blindCast<MongoIndexInput, 'the keys and options above are the MongoIndex input fields'>(input),
  );
}

function scopedStorageIndex(
  written: IndexNode,
  modelName: string,
  scope: IndexPathScope,
  polymorphicScope: PolymorphicIndexScope | undefined,
): ApplyScopeResult {
  const storageIndex = toStorageIndex(written, modelName, scope);
  return polymorphicScope === undefined
    ? { kind: 'ok', index: storageIndex }
    : applyPolymorphicScopeToMongoIndex(storageIndex, polymorphicScope);
}

function toStorageCollectionOptions(
  opts: MongoCollectionOptionsAuthoringInput,
): MongoCollectionOptions {
  const input: MongoCollectionOptionsInput = {
    ...(opts.capped
      ? { capped: { size: opts.size ?? 0, ...(opts.max != null && { max: opts.max }) } }
      : {}),
    ...ifDefined('storageEngine', opts.storageEngine),
    ...ifDefined('indexOptionDefaults', opts.indexOptionDefaults),
    ...ifDefined('collation', opts.collation),
    ...ifDefined('timeseries', opts.timeseries),
    ...(opts.clusteredIndex !== undefined && {
      clusteredIndex:
        opts.clusteredIndex.name !== undefined ? { name: opts.clusteredIndex.name } : {},
    }),
    ...ifDefined('expireAfterSeconds', opts.expireAfterSeconds),
    ...ifDefined('changeStreamPreAndPostImages', opts.changeStreamPreAndPostImages),
  };
  return new MongoCollectionOptions(input);
}

/** Whether a wildcard key could take the place of `replaced` in this index. An index has at most one, and MongoDB allows none in a unique, TTL, text, hashed or geospatial index. */
function wildcardFits(index: IndexNode, replaced: string): boolean {
  const { unique, expireAfterSeconds } = index.options ?? {};
  return (
    unique !== true &&
    expireAfterSeconds === undefined &&
    Object.entries(index.fields).every(
      ([key, direction]) =>
        (key === replaced || !isWildcardKey(key)) && (direction === 1 || direction === -1),
    )
  );
}

function holdsAnyDocument(part: IndexPathPart, lookups: TypeLookups): boolean {
  if (part.type?.kind !== 'scalar') return false;
  const bsonTypes = bsonTypesOfCodec(part.type.codecId, lookups);
  return bsonTypes !== undefined && (bsonTypes.length === 0 || bsonTypes.includes('object'));
}

function indexPathRefusal(
  written: IndexNode,
  key: IndexKey,
  signature: string,
  input: IndexCheckInput,
): BuildRefusal | undefined {
  for (const indexKey of Object.keys(written.fields)) {
    const path = pathOfIndexKey(indexKey);
    if (path === undefined) continue;
    const resolved = resolveIndexPath(path, key.model, input.scope);
    if (resolved.ok) continue;
    const problem = resolved.failure;
    if (problem.kind === 'fieldUnknown') {
      const { owner, fieldName } = problem;
      return { kind: 'indexFieldUnknown', key, path, owner, fieldName, signature };
    }
    const obstacle: IndexPathObstacle =
      problem.kind === 'otherCollection'
        ? { kind: 'otherCollection', model: problem.toModel }
        : holdsAnyDocument(problem.part, input.lookups)
          ? { kind: 'anyValue', wildcardFits: wildcardFits(written, indexKey) }
          : { kind: 'value' };
    const { partPath } = problem;
    return { kind: 'indexPathBlocked', key, path, partPath, obstacle, signature };
  }
  return undefined;
}

/** The options of the model's collection, which one of the models stored in it declares. */
function collectionOptionsOf(
  { collection }: ModelNode,
  scope: IndexPathScope,
): MongoCollectionOptionsAuthoringInput | undefined {
  return [...scope.models.values()].find(
    (model) => model.collection === collection && model.collectionOptions !== undefined,
  )?.collectionOptions;
}

/**
 * Whether the index is on `_id` alone and MongoDB creates no such index. It has its own ascending one, ignores another and refuses a descending one and any option. A time-series collection has none and takes both, but introspection leaves out every index with the key `{ _id: 1 }`, so only a descending one can be verified there.
 */
function isUnsupportedIdIndex(index: IndexNode, model: ModelNode, scope: IndexPathScope): boolean {
  const [first, ...rest] = Object.entries(index.fields);
  if (first === undefined || rest.length > 0) return false;
  const [key, direction] = first;
  if (direction !== 1 && direction !== -1) return false;
  if (storedIndexKey(key, model.modelName, scope) !== DOCUMENT_ID) return false;
  return direction === 1 || collectionOptionsOf(model, scope)?.timeseries === undefined;
}

function isTextIndex(index: IndexNode): boolean {
  return Object.values(index.fields).includes('text');
}

function holdsList({ many, type }: IndexPathPart, lookups: TypeLookups): boolean {
  if (many !== false) return true;
  const bsonTypes = type?.kind === 'scalar' ? bsonTypesOfCodec(type.codecId, lookups) : undefined;
  return bsonTypes?.length === 1 && bsonTypes[0] === 'array';
}

/** Whether a key leads to or through a list, which MongoDB refuses to store under a hashed index, an empty one included. */
function leadsThroughList(key: string, modelName: string, input: IndexCheckInput): boolean {
  const resolved = resolveIndexPath(key, modelName, input.scope);
  return resolved.ok && resolved.value.some((part) => holdsList(part, input.lookups));
}

/** The default collation the models give each collection that has one. */
export function collationsByCollection(
  models: readonly ModelNode[],
): ReadonlyMap<string, MongoCollation> {
  return new Map(
    models.flatMap(({ collection, collectionOptions }) =>
      collection && collectionOptions?.collation
        ? [[collection, collectionOptions.collation] as const]
        : [],
    ),
  );
}

/** The `indexLookupKey` of the index as MongoDB ends up with it, not as written: an index without a collation has its collection's default one, and `simple` is the same as no collation. */
export function effectiveIndexLookupKey(
  index: MongoIndexLookupInput,
  collectionCollation: MongoCollation | undefined,
): string {
  const collation = index.collation ?? collectionCollation;
  return indexLookupKey({
    ...index,
    collation: collation?.locale === 'simple' ? undefined : collation,
  });
}

/** Whether the index has a key MongoDB indexes only with the `simple` collation, and has another: the one it names, or else its collection's default. */
function hasUnsupportedCollation(
  index: IndexNode,
  collectionCollation: MongoCollation | undefined,
): boolean {
  const collation = index.options?.collation ?? collectionCollation;
  if (collation === undefined || collation.locale === 'simple') return false;
  const directions = Object.values(index.fields);
  return directions.includes('text') || directions.includes('2d');
}

/** The first shape rule an index breaks, of those MongoDB enforces when it creates the index. */
function indexShapeProblem(
  index: IndexNode,
  model: ModelNode,
  input: IndexCheckInput,
): IndexShapeRule | undefined {
  if (isUnsupportedIdIndex(index, model, input.scope)) return 'document-id';
  const keys = Object.entries(index.fields);
  const hasWildcard = keys.some(([key]) => isWildcardKey(key));
  const directions = keys.map(([, direction]) => direction);
  const options = index.options ?? {};
  if (hasWildcard && options.unique) return 'unique-wildcard';
  if (
    hasWildcard &&
    directions.some((direction) => ['hashed', '2d', '2dsphere'].includes(String(direction)))
  ) {
    return 'wildcard-with-type';
  }
  if (directions.includes('hashed') && keys.length > 1) return 'hashed-several-fields';
  if (directions.includes('hashed') && options.unique) return 'unique-hashed';
  if (
    directions.includes('hashed') &&
    keys.some(([key]) => leadsThroughList(key, model.modelName, input))
  ) {
    return 'hashed-list';
  }
  if (hasWildcard && options.expireAfterSeconds !== undefined) return 'ttl-with-wildcard';
  if (keys.length > 1 && options.expireAfterSeconds !== undefined) return 'ttl-several-fields';
  if (!hasWildcard && options.wildcardProjection !== undefined) {
    return 'projection-without-wildcard';
  }
  if (options.collation !== undefined && !options.collation.locale)
    return 'collation-without-locale';
  return undefined;
}

function resolveVariantScope(
  model: ModelNode,
  modelsByName: ReadonlyMap<string, ModelNode>,
  variantValues: ReadonlyMap<string, string>,
): PolymorphicIndexScope | undefined {
  if (!model.base) return undefined;
  const base = modelsByName.get(model.base.model);
  const discriminatorField = base?.discriminator?.field;
  const discriminatorValue = variantValues.get(model.modelName);
  if (base === undefined || !discriminatorField || discriminatorValue === undefined) {
    return undefined;
  }
  return {
    discriminatorField: storedFieldNameIn(base.fields, discriminatorField),
    discriminatorValue,
  };
}

/** What the builder makes of one index a model writes, before it compares the index with the others in its collection. */
export type CheckedIndex =
  | { readonly kind: 'accepted'; readonly written: IndexNode; readonly index: MongoIndex }
  | { readonly kind: 'refused'; readonly refusal: BuildRefusal };

/** What the indexes of a model are checked against. */
export interface IndexCheckInput {
  readonly scope: IndexPathScope;
  readonly variantValues: ReadonlyMap<string, string>;
  readonly lookups: TypeLookups;
}

/**
 * Each index the model writes, in order: the storage index, with a variant's discriminator scope applied, or the builder's refusal of it for a path that names no field, a shape MongoDB refuses or a scope conflict.
 */
export function checkModelIndexes(
  model: ModelNode,
  input: IndexCheckInput,
): readonly CheckedIndex[] {
  const { scope, variantValues } = input;
  const polymorphicScope = resolveVariantScope(model, scope.models, variantValues);
  return (model.indexes ?? []).map((written, position): CheckedIndex => {
    const key: IndexKey = { kind: 'index', model: model.modelName, position };
    const signature = indexSignature(written, model.modelName, scope);
    const pathRefusal = indexPathRefusal(written, key, signature, input);
    if (pathRefusal !== undefined) return { kind: 'refused', refusal: pathRefusal };
    const shapeProblem = indexShapeProblem(written, model, input);
    if (shapeProblem !== undefined) {
      return {
        kind: 'refused',
        refusal: { kind: 'indexShape', key, rule: shapeProblem, signature },
      };
    }
    const scoped = scopedStorageIndex(written, model.modelName, scope, polymorphicScope);
    if (scoped.kind === 'conflict') {
      return {
        kind: 'refused',
        refusal: { kind: 'indexScopeConflict', key, reason: scoped.reason, signature },
      };
    }
    if (scoped.index.sparse === true && scoped.index.partialFilterExpression !== undefined) {
      return {
        kind: 'refused',
        refusal: { kind: 'indexShape', key, rule: 'sparse-with-filter', signature },
      };
    }
    return { kind: 'accepted', written, index: scoped.index };
  });
}

function checkNoCollectionSettings(model: ModelNode, refusals: BuildRefusal[]): void {
  const key = { kind: 'collectionSettings', model: model.modelName } as const;
  if (model.indexes && model.indexes.length > 0) {
    refusals.push({ kind: 'collectionSettingWithoutCollection', key, setting: 'indexes' });
  }
  if (model.collectionOptions) {
    refusals.push({
      kind: 'collectionSettingWithoutCollection',
      key,
      setting: 'collectionOptions',
    });
  }
  if (model.controlPolicy) {
    refusals.push({ kind: 'collectionSettingWithoutCollection', key, setting: 'controlPolicy' });
  }
}

interface IndexOwner {
  readonly key: IndexKey;
  readonly signature: string;
  readonly namesCollation: boolean;
}

/** Each collection the models are stored in, with its indexes, options and control policy. Validators are added later. */
export function buildCollections(input: {
  readonly models: readonly ModelNode[];
  readonly valueObjects: ContractDefinition['valueObjects'];
  readonly variantValues: ReadonlyMap<string, string>;
  readonly lookups: TypeLookups;
  readonly refusals: BuildRefusal[];
}): Record<string, MongoCollectionInput> {
  const { models, valueObjects, variantValues, lookups, refusals } = input;
  const intermediate: Record<string, MongoCollectionInput> = {};
  const indexOwnersByCollection = new Map<string, Map<string, IndexOwner>>();
  const indexNameOwnersByCollection = new Map<string, Map<string, IndexKey>>();
  const textIndexCollections = new Set<string>();
  const scope = indexPathScopeOf(models, valueObjects);
  const collationByCollection = collationsByCollection(models);

  for (const model of models) {
    const { modelName, collection } = model;
    if (!collection) {
      checkNoCollectionSettings(model, refusals);
      continue;
    }
    const collectionKey = { kind: 'collectionSettings', model: modelName } as const;
    const existingCollection: MongoCollectionInput = ownEntry(intermediate, collection) ?? {};
    const existingIndexes = existingCollection.indexes ?? [];
    const indexOwners = indexOwnersByCollection.get(collection) ?? new Map<string, IndexOwner>();
    indexOwnersByCollection.set(collection, indexOwners);
    const nameOwners = indexNameOwnersByCollection.get(collection) ?? new Map<string, IndexKey>();
    indexNameOwnersByCollection.set(collection, nameOwners);

    if (existingCollection.options && model.collectionOptions) {
      refusals.push({
        kind: 'collectionSettingTwice',
        key: collectionKey,
        setting: 'collectionOptions',
        collection,
      });
    }
    if (existingCollection.control !== undefined && model.controlPolicy) {
      refusals.push({
        kind: 'collectionSettingTwice',
        key: collectionKey,
        setting: 'controlPolicy',
        collection,
      });
    }

    const storageIndexes: MongoIndex[] = [];
    checkModelIndexes(model, { scope, variantValues, lookups }).forEach((checked, position) => {
      if (checked.kind === 'refused') {
        refusals.push(checked.refusal);
        return;
      }
      const key: IndexKey = { kind: 'index', model: modelName, position };
      const signature = indexSignature(checked.written, modelName, scope);
      if (hasUnsupportedCollation(checked.written, collationByCollection.get(collection))) {
        refusals.push({
          kind: 'indexShape',
          key,
          rule: 'text-or-2d-with-collation',
          signature,
        });
        return;
      }
      if (isTextIndex(checked.written)) {
        if (textIndexCollections.has(collection)) {
          refusals.push({ kind: 'indexShape', key, rule: 'second-text-index', signature });
          return;
        }
        textIndexCollections.add(collection);
      }
      const lookupKey = effectiveIndexLookupKey(
        checked.index,
        collationByCollection.get(collection),
      );
      const namesCollation = checked.index.collation !== undefined;
      const first = indexOwners.get(lookupKey);
      if (first !== undefined) {
        refusals.push({
          kind: 'indexDuplicate',
          key,
          collection,
          firstModel: first.key.model,
          firstPosition: first.key.position,
          firstSignature: first.signature,
          signature,
          equalByDefaultCollation: first.namesCollation !== namesCollation,
        });
        return;
      }
      const firstNamed = nameOwners.get(checked.index.name);
      if (firstNamed !== undefined) {
        refusals.push({
          kind: 'indexNameDuplicate',
          key,
          collection,
          name: checked.index.name,
          firstModel: firstNamed.model,
          firstPosition: firstNamed.position,
        });
        return;
      }
      indexOwners.set(lookupKey, { key, signature, namesCollation });
      nameOwners.set(checked.index.name, key);
      storageIndexes.push(checked.index);
    });

    const storageOptions = model.collectionOptions
      ? toStorageCollectionOptions(model.collectionOptions)
      : undefined;

    defineOwn(intermediate, collection, {
      ...existingCollection,
      ...(storageIndexes.length > 0 ? { indexes: [...existingIndexes, ...storageIndexes] } : {}),
      ...ifDefined('options', storageOptions),
      ...ifDefined('control', model.controlPolicy),
    });
  }

  return intermediate;
}
