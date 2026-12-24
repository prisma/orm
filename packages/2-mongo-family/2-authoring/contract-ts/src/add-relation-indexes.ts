import type { AuthoringWarning, DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import {
  type CollectionControlPolicies,
  collectionControlPolicyOf,
  DOCUMENT_ID,
  type MongoIndex,
  type PolymorphicIndexScope,
} from '@internal/mongo-contract';
import { defaultIndexNameOf, isWildcardKey } from './build-collections';
import { storedFieldNameIn } from './build-models';
import type { IndexKey, RelationKey } from './build-refusals';
import { type CheckedModel, checkedModelsOf } from './checked-models';
import type {
  AuthoredContractDefinition,
  AuthoredModelNode,
  AuthoredRelationNode,
  ContractDefinition,
  IndexNode,
  RelationNode,
} from './contract-definition';

/** A relation whose index cannot be added, because an index that does not serve the relation has its name. */
export interface RelationIndexRefusal {
  readonly kind: 'relationIndexNameTaken';
  readonly key: RelationKey;
  readonly collection: string;
  readonly name: string;
  /** The index that has the name: one a model writes, at its written position, or one another relation gets. */
  readonly takenBy: IndexKey | RelationKey;
}

/** The definition with an index for each relation that needs one, with the warnings about them, and the relations refused. */
export interface RelationIndexes {
  readonly definition: ContractDefinition;
  readonly refusals: readonly RelationIndexRefusal[];
}

/** A relation that holds its join fields and that `_id` does not already serve. */
interface IndexableRelation {
  readonly key: RelationKey;
  readonly collection: string;
  readonly localFields: readonly string[];
  readonly storedFields: readonly string[];
  readonly variantScope: PolymorphicIndexScope | undefined;
  /** The `index` the source wrote. */
  readonly choice: boolean | undefined;
  readonly name: string;
  readonly index: IndexNode;
}

interface HeldIndex {
  readonly key: IndexKey;
  readonly index: MongoIndex;
}

function indexableRelations(checked: CheckedModel): readonly IndexableRelation[] {
  const { model, collection, variantScope } = checked;
  const variantIsRefused = model.base !== undefined && variantScope === undefined;
  if (variantIsRefused) return [];
  const declared = new Set(model.fields.map((field) => field.fieldName));
  const relations: readonly AuthoredRelationNode[] = model.relations ?? [];
  return relations.flatMap((relation) => {
    if (relation.cardinality !== 'N:1') return [];
    const { localFields } = relation.on;
    if (localFields.length === 0 || !localFields.every((field) => declared.has(field))) return [];
    const storedFields = localFields.map((field) => storedFieldNameIn(model.fields, field));
    if (storedFields.length === 1 && storedFields[0] === DOCUMENT_ID) return [];
    const fields = Object.fromEntries(localFields.map((field) => [field, 1 as const]));
    const name = defaultIndexNameOf({ fields }, model.fields);
    return [
      {
        key: { kind: 'relation', model: model.modelName, relation: relation.relationName },
        collection,
        localFields,
        storedFields,
        variantScope,
        choice: relation.index,
        name,
        index: {
          fields,
          options: { name },
          ...(model.base === undefined ? {} : { coversCollection: true }),
        },
      },
    ];
  });
}

/** Whether the index holds every document the relation can look for: it has no filter, or only the condition of the variant that declares the relation. */
function holdsRelationDocuments(
  filter: MongoIndex['partialFilterExpression'],
  variantScope: PolymorphicIndexScope | undefined,
): boolean {
  if (filter === undefined) return true;
  return (
    variantScope !== undefined &&
    Object.keys(filter).length === 1 &&
    Object.hasOwn(filter, variantScope.discriminatorField) &&
    filter[variantScope.discriminatorField] === variantScope.discriminatorValue
  );
}

function servesRelation(index: MongoIndex, relation: IndexableRelation): boolean {
  if (index.sparse || index.collation !== undefined) return false;
  if (!holdsRelationDocuments(index.partialFilterExpression, relation.variantScope)) return false;
  const beginsWithRelationFields = relation.storedFields.every(
    (field, position) => index.keys[position]?.field === field,
  );
  if (!beginsWithRelationFields) return false;
  if (index.keys.length === 1 && index.keys[0]?.direction === 'hashed') return true;
  return index.keys.every(
    ({ field, direction }) => (direction === 1 || direction === -1) && !isWildcardKey(field),
  );
}

function beginsWith(fields: readonly string[], start: readonly string[]): boolean {
  return start.every((field, position) => fields[position] === field);
}

function heldIndexes(checkedModels: readonly CheckedModel[]): readonly HeldIndex[] {
  return checkedModels.flatMap(({ model, indexes }) =>
    indexes.flatMap((checked, position): HeldIndex[] =>
      checked.kind === 'accepted'
        ? [{ key: { kind: 'index', model: model.modelName, position }, index: checked.index }]
        : [],
    ),
  );
}

function decideCollection(
  checkedModels: readonly CheckedModel[],
  wantsIndex: (relation: IndexableRelation) => boolean,
): {
  readonly added: readonly IndexableRelation[];
  readonly refusals: readonly RelationIndexRefusal[];
} {
  const held = heldIndexes(checkedModels);
  const candidates = checkedModels.flatMap(indexableRelations).filter(wantsIndex);
  const longestFirst = [...candidates].sort(
    (a, b) => b.storedFields.length - a.storedFields.length,
  );
  const settled: IndexableRelation[] = [];
  const added = new Set<IndexableRelation>();
  const refusals: RelationIndexRefusal[] = [];
  for (const relation of longestFirst) {
    if (held.some(({ index }) => servesRelation(index, relation))) continue;
    if (settled.some((other) => beginsWith(other.storedFields, relation.storedFields))) continue;
    const takenBy =
      held.find(({ index }) => index.name === relation.name)?.key ??
      settled.find((other) => other.name === relation.name)?.key;
    settled.push(relation);
    if (takenBy === undefined) {
      added.add(relation);
      continue;
    }
    const { key, collection, name } = relation;
    refusals.push({ kind: 'relationIndexNameTaken', key, collection, name, takenBy });
  }
  return { added: candidates.filter((relation) => added.has(relation)), refusals };
}

function byCollection(
  checkedModels: readonly CheckedModel[],
): ReadonlyMap<string, readonly CheckedModel[]> {
  const grouped = new Map<string, CheckedModel[]>();
  for (const checked of checkedModels) {
    const models = grouped.get(checked.collection);
    if (models === undefined) grouped.set(checked.collection, [checked]);
    else models.push(checked);
  }
  return grouped;
}

function controlPoliciesOf(
  checkedModels: readonly CheckedModel[],
  definition: ContractDefinition,
): CollectionControlPolicies {
  return {
    collections: Object.fromEntries(
      checkedModels.flatMap(({ model, collection }) =>
        model.controlPolicy === undefined ? [] : [[collection, model.controlPolicy]],
      ),
    ),
    defaultControlPolicy: definition.defaultControlPolicy,
  };
}

function toleratedCollectionWarning(relation: IndexableRelation): AuthoringWarning {
  const { key, collection, name } = relation;
  const label = `${key.model}.${key.relation}`;
  return {
    code: 'PN_RELATION_INDEX_ON_TOLERATED_COLLECTION',
    message: `Relation "${label}" adds the index "${name}" to collection "${collection}", whose control policy is "tolerated". Prisma creates the index only together with the collection, so db verify fails if the collection already exists without it. Set index: false on the relation to leave the index out, or index: true to keep it without this warning.`,
    item: `relation "${label}" (index "${name}" on "${collection}")`,
    summary:
      'relations add an index to a collection whose control policy is "tolerated". Prisma creates such an index only together with its collection, so db verify fails if the collection already exists without it. Set index: false on a relation to leave its index out, or index: true to keep it without this warning.',
  };
}

function withoutIndexChoice(relation: AuthoredRelationNode): RelationNode {
  if (relation.on === undefined) return relation;
  const { index: _, ...rest } = relation;
  return rest;
}

/**
 * Gives each relation that holds the join fields an ascending index on their stored names, in the order written, with MongoDB's default name, such as `authorId_1`. The index covers the whole collection, also when a variant declares the relation.
 *
 * A relation gets none when it says `index: false`, when its only field is stored as `_id`, or when another index of the collection serves it. On an `external` or `observed` collection it gets one only when it says `index: true`; on a `tolerated` one it gets it with a warning, unless it says `index: true`. A relation whose index name an index that does not serve it already has is refused. The Prisma 8 authoring sources call this after `nameIndexes` and before `mergeRedundantIndexes`; the added indexes come after those a model writes.
 */
export function addRelationIndexes(
  definition: AuthoredContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): RelationIndexes {
  const checkedModels = checkedModelsOf(definition, codecLookup, dataTypes);
  const policies = controlPoliciesOf(checkedModels, definition);
  const refusals: RelationIndexRefusal[] = [];
  const warnings: AuthoringWarning[] = [];
  const addedByModel = new Map<string, IndexNode[]>();
  for (const [collection, models] of byCollection(checkedModels)) {
    const policy = collectionControlPolicyOf(collection, policies);
    const impliesIndexes = policy === 'managed' || policy === 'tolerated';
    const decided = decideCollection(models, ({ choice }) => choice ?? impliesIndexes);
    refusals.push(...decided.refusals);
    for (const relation of decided.added) {
      const { key, index, choice } = relation;
      addedByModel.set(key.model, [...(addedByModel.get(key.model) ?? []), index]);
      if (policy === 'tolerated' && choice === undefined) {
        warnings.push(toleratedCollectionWarning(relation));
      }
    }
  }
  const withIndexes = (model: AuthoredModelNode) => {
    const added = addedByModel.get(model.modelName);
    return {
      ...model,
      ...(model.relations === undefined
        ? {}
        : { relations: model.relations.map(withoutIndexChoice) }),
      ...(added === undefined ? {} : { indexes: [...(model.indexes ?? []), ...added] }),
    };
  };
  return {
    definition: {
      ...definition,
      models: definition.models.map(withIndexes),
      warnings:
        warnings.length === 0 ? definition.warnings : [...(definition.warnings ?? []), ...warnings],
    },
    refusals,
  };
}

/** A relation no index serves, with the fields an index for it needs, by their names in the schema. */
export interface UnindexedRelation {
  readonly key: RelationKey;
  readonly fields: readonly string[];
}

/** Each relation that holds the join fields and that no index of its collection serves, for a source that describes a database and adds no index itself. */
export function unindexedRelationsOf(
  definition: ContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): readonly UnindexedRelation[] {
  const checkedModels = checkedModelsOf(definition, codecLookup, dataTypes);
  return [...byCollection(checkedModels).values()].flatMap((models) => {
    const held = heldIndexes(models);
    return models
      .flatMap(indexableRelations)
      .filter((relation) => !held.some(({ index }) => servesRelation(index, relation)))
      .map(({ key, localFields }) => ({ key, fields: localFields }));
  });
}
