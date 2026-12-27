import {
  type ApplyScopeResult,
  applyPolymorphicScopeToMongoIndex,
  defaultMongoIndexName,
  indexLookupKey,
  type MongoCollectionInput,
  MongoCollectionOptions,
  type MongoCollectionOptionsAuthoringInput,
  type MongoCollectionOptionsInput,
  MongoIndex,
  type MongoIndexFilter,
  type MongoIndexInput,
  type MongoIndexLookupInput,
  type PolymorphicIndexScope,
} from '@internal/mongo-contract';
import { storedIndexFilter } from '@internal/mongo-contract/index-filter';
import type { MongoCollation } from '@internal/mongo-value';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { storedFieldNameIn } from './build-models';
import type { BuildRefusal, IndexKey, IndexShapeRule } from './build-refusals';
import type { FieldNode, IndexNode, ModelNode } from './contract-definition';
import { defineOwn, ownEntry } from './own-keys';

/** The stored form of an index key: the field's stored name, with a wildcard scope kept. */
function storedIndexKey(fields: readonly FieldNode[], key: string): string {
  const wildcardMatch = key.match(/^(.+)\.\$\*\*$/);
  const scope = wildcardMatch?.[1];
  if (scope !== undefined) return `${storedFieldNameIn(fields, scope)}.$**`;
  return key === '$**' ? key : storedFieldNameIn(fields, key);
}

/** The name MongoDB gives the index when it is created without one, from its stored keys. */
export function defaultIndexNameOf(index: IndexNode, fields: readonly FieldNode[]): string {
  return defaultMongoIndexName(
    Object.entries(index.fields).map(([field, direction]) => ({
      field: storedIndexKey(fields, field),
      direction,
    })),
  );
}

/** The index as its refusals show it: as written, without a name that is only the default. */
function indexSignature(index: IndexNode, fields: readonly FieldNode[]): string {
  const name = index.options?.name;
  if (name === undefined || name !== defaultIndexNameOf(index, fields)) {
    return canonicalStringify(index);
  }
  const { name: _, ...options } = index.options ?? {};
  return canonicalStringify(
    Object.keys(options).length === 0 ? { fields: index.fields } : { ...index, options },
  );
}

/** The index as a refusal of its filter shows it: without the filter. */
export function signatureWithoutFilter(index: IndexNode, fields: readonly FieldNode[]): string {
  const { partialFilterExpression: _, ...options } = index.options ?? {};
  return indexSignature({ fields: index.fields, options }, fields);
}

function toStorageIndex(index: IndexNode, fields: readonly FieldNode[]): MongoIndex {
  if (index.options?.name === undefined) {
    throw new InvariantError(
      `An index on ${Object.keys(index.fields).join(', ')} reached the MongoDB contract builder without a name. Call nameIndexes on the definition before building it.`,
    );
  }
  const keys = Object.entries(index.fields).map(([field, direction]) => ({
    field: storedIndexKey(fields, field),
    direction,
  }));
  const input: Record<string, unknown> = { keys };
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
  fields: readonly FieldNode[],
  polymorphicScope: PolymorphicIndexScope | undefined,
): ApplyScopeResult {
  const storageIndex = toStorageIndex(written, fields);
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

function findMissingIndexField(index: IndexNode, fields: readonly FieldNode[]): string | undefined {
  for (const fieldName of Object.keys(index.fields)) {
    const wildcardMatch = fieldName.match(/^(.+)\.\$\*\*$/);
    const lookupName = wildcardMatch ? wildcardMatch[1] : fieldName;
    if (lookupName === undefined || lookupName.length === 0) continue;
    if (lookupName === '$**') continue;
    if (!fields.some((field) => field.fieldName === lookupName)) {
      return lookupName;
    }
  }
  return undefined;
}

function isWildcardKey(key: string): boolean {
  return key === '$**' || key.endsWith('.$**');
}

function isTextIndex(index: IndexNode): boolean {
  return Object.values(index.fields).includes('text');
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
function indexShapeProblem(index: IndexNode): IndexShapeRule | undefined {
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
  if (hasWildcard && options.expireAfterSeconds !== undefined) return 'ttl-with-wildcard';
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

/** The index with its filter as the contract holds it, or the builder's refusal of a value in it. */
function withStoredFilter(
  index: IndexNode,
  key: IndexKey,
  fields: readonly FieldNode[],
): Result<IndexNode, BuildRefusal> {
  const filter = index.options?.partialFilterExpression;
  if (filter === undefined) return ok(index);
  const stored = storedIndexFilter(filter);
  if (!stored.ok) {
    return notOk({
      kind: 'indexFilter',
      key,
      refusal: stored.failure,
      signature: signatureWithoutFilter(index, fields),
    });
  }
  const partialFilterExpression = blindCast<
    MongoIndexFilter,
    'a filter in stored form is plain JSON'
  >(stored.value);
  return ok({ ...index, options: { ...index.options, partialFilterExpression } });
}

/** What the builder makes of one index a model writes, before it compares the index with the others in its collection. */
export type CheckedIndex =
  | { readonly kind: 'accepted'; readonly written: IndexNode; readonly index: MongoIndex }
  | { readonly kind: 'refused'; readonly refusal: BuildRefusal };

/**
 * Each index the model writes, in order: the storage index, with a variant's discriminator scope applied, or the builder's refusal of it for a value in its filter, an unknown field, a shape MongoDB refuses or a scope conflict.
 */
export function checkModelIndexes(
  model: ModelNode,
  modelsByName: ReadonlyMap<string, ModelNode>,
  variantValues: ReadonlyMap<string, string>,
): readonly CheckedIndex[] {
  const polymorphicScope = resolveVariantScope(model, modelsByName, variantValues);
  return (model.indexes ?? []).map((authored, position): CheckedIndex => {
    const key: IndexKey = { kind: 'index', model: model.modelName, position };
    const converted = withStoredFilter(authored, key, model.fields);
    if (!converted.ok) return { kind: 'refused', refusal: converted.failure };
    const written = converted.value;
    const signature = indexSignature(written, model.fields);
    const missingField = findMissingIndexField(written, model.fields);
    if (missingField !== undefined) {
      return {
        kind: 'refused',
        refusal: { kind: 'indexFieldUnknown', key, fieldName: missingField, signature },
      };
    }
    const shapeProblem = indexShapeProblem(written);
    if (shapeProblem !== undefined) {
      return {
        kind: 'refused',
        refusal: { kind: 'indexShape', key, rule: shapeProblem, signature },
      };
    }
    const scoped = scopedStorageIndex(written, model.fields, polymorphicScope);
    if (scoped.kind === 'conflict') {
      return {
        kind: 'refused',
        refusal: { kind: 'indexScopeConflict', key, reason: scoped.reason, signature },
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
  readonly filter: string;
}

/** Each collection the models are stored in, with its indexes, options and control policy. Validators are added later. */
export function buildCollections(input: {
  readonly models: readonly ModelNode[];
  readonly variantValues: ReadonlyMap<string, string>;
  readonly refusals: BuildRefusal[];
}): Record<string, MongoCollectionInput> {
  const { models, variantValues, refusals } = input;
  const intermediate: Record<string, MongoCollectionInput> = {};
  const indexOwnersByCollection = new Map<string, Map<string, IndexOwner>>();
  const indexNameOwnersByCollection = new Map<string, Map<string, IndexKey>>();
  const textIndexCollections = new Set<string>();
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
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
    checkModelIndexes(model, modelsByName, variantValues).forEach((checked, position) => {
      if (checked.kind === 'refused') {
        refusals.push(checked.refusal);
        return;
      }
      const key: IndexKey = { kind: 'index', model: modelName, position };
      const signature = indexSignature(checked.written, model.fields);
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
      const filter = canonicalStringify(checked.index.partialFilterExpression ?? null);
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
          equalByNumberValue: first.filter !== filter,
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
      indexOwners.set(lookupKey, { key, signature, namesCollation, filter });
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
