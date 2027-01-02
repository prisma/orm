import type { AuthoringWarning, DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import {
  type CollectionControlPolicies,
  collectionControlPolicyOf,
  DOCUMENT_ID,
  type MongoIndex,
  type PolymorphicIndexScope,
} from '@internal/mongo-contract';
import type { NonExhaustive } from '@internal/utils/types';
import {
  collationsByCollection,
  defaultIndexNameOf,
  effectiveCollation,
  isWildcardKey,
} from './build-collections';
import { storedFieldNameIn } from './build-models';
import type { IndexKey, RelationKey } from './build-refusals';
import { collationsMatch } from './collation';
import type { ContractDefinition, IndexNode, ModelNode } from './contract-definition';
import type { IndexNodeWithoutVariantScope } from './index-without-variant-scope';
import {
  type ModelWithCheckedIndexes,
  modelsWithCheckedIndexes,
} from './models-with-checked-indexes';

/** A relation whose index cannot be added, because an index that does not serve the relation has its name. */
export interface RelationIndexRefusal {
  readonly kind: 'relationIndexNameTaken';
  readonly key: RelationKey;
  readonly collection: string;
  readonly name: string;
  /** The index that has the name: either one written on a model, with its position there, or the one another relation gets. */
  readonly takenBy: IndexKey | RelationKey;
  /** Whether that index is unique. Renaming it would drop it and leave its uniqueness unenforced until it is built again. */
  readonly takenByUnique: boolean;
  /** Why that index does not serve the relation: it does not begin with the relation's fields, has a key that is neither ascending nor descending, is sparse, has a filter, holds only the documents of another variant, or has another collation than its collection. Undefined when another relation gets the index. */
  readonly notServingReason:
    | NonExhaustive<'collation' | 'fields' | 'filter' | 'keyKind' | 'sparse' | 'variant'>
    | undefined;
  /** The relation's join fields, by their names in the source. */
  readonly localFields: readonly string[];
  /** The name to suggest for a plain index the user writes for the relation. On a variant it holds the model's name, because two variants need two indexes with two names. */
  readonly suggestedIndexName: string;
}

type NotServingReason = NonNullable<RelationIndexRefusal['notServingReason']>;

/** The `index` choices of a definition's relations, by `relationIndexChoiceKey`. */
export type RelationIndexChoices = ReadonlyMap<string, boolean>;

export function relationIndexChoiceKey(model: string, relation: string): string {
  return JSON.stringify([model, relation]);
}

/** The definition with the relation indexes and their warnings added, and the relations whose index cannot be added. */
export interface DefinitionWithRelationIndexes {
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
  /** The relation's `index: true` or `index: false`; undefined when the source writes neither. */
  readonly choice: boolean | undefined;
  readonly name: string;
  readonly onVariant: boolean;
  readonly indexToAdd: IndexNode;
}

interface AcceptedIndex {
  readonly key: IndexKey;
  readonly index: MongoIndex;
  /** Whether the index compares text by another collation than its collection. */
  readonly hasOtherCollation: boolean;
  /** The condition of the variant whose model writes the index. */
  readonly variantScope: PolymorphicIndexScope | undefined;
}

/** An index to add for one or more relations. It is built from `relation`, the one with the most fields. */
interface RelationIndex {
  readonly relation: IndexableRelation;
  /** The relations it serves, `relation` included. */
  readonly servedRelations: readonly IndexableRelation[];
}

function storedListNames({ model }: ModelWithCheckedIndexes): readonly string[] {
  return model.fields
    .filter((field) => field.many !== false)
    .map((field) => storedFieldNameIn(model.fields, field.fieldName));
}

/** For each model of the collection, the stored names of the lists one of its documents can hold. A variant's document holds its base's fields too. */
function listFieldsOfEachModel(
  checkedModels: readonly ModelWithCheckedIndexes[],
): readonly ReadonlySet<string>[] {
  const own = new Map(
    checkedModels.map((checked) => [checked.model.modelName, storedListNames(checked)]),
  );
  return checkedModels.map(({ model }) => {
    const inherited = model.base === undefined ? undefined : own.get(model.base.model);
    return new Set([...(own.get(model.modelName) ?? []), ...(inherited ?? [])]);
  });
}

function indexableRelations(
  checked: ModelWithCheckedIndexes,
  listFields: readonly ReadonlySet<string>[],
  choices: RelationIndexChoices,
): readonly IndexableRelation[] {
  const { model, collection, variantScope } = checked;
  const variantIsRefused = model.base !== undefined && variantScope === undefined;
  if (variantIsRefused) return [];
  const declared = new Set(model.fields.map((field) => field.fieldName));
  return (model.relations ?? []).flatMap((relation) => {
    if (relation.cardinality !== 'N:1') return [];
    const { localFields } = relation.on;
    if (localFields.length === 0 || !localFields.every((field) => declared.has(field))) return [];
    const storedFields = localFields.map((field) => storedFieldNameIn(model.fields, field));
    // MongoDB cannot index two arrays of one document, so such an index would make writes fail.
    const storesTwo = (lists: ReadonlySet<string>) =>
      storedFields.filter((field) => lists.has(field)).length > 1;
    if (listFields.some(storesTwo)) return [];
    if (storedFields.length === 1 && storedFields[0] === DOCUMENT_ID) return [];
    const fields = Object.fromEntries(localFields.map((field) => [field, 1 as const]));
    const name = defaultIndexNameOf({ fields }, model.fields);
    const index: IndexNode = { fields, options: { name } };
    const withoutVariantScope: IndexNodeWithoutVariantScope = {
      ...index,
      ignoresVariantScope: true,
    };
    const onVariant = model.base !== undefined;
    return [
      {
        key: { kind: 'relation', model: model.modelName, relation: relation.relationName },
        collection,
        localFields,
        storedFields,
        variantScope,
        choice: choices.get(relationIndexChoiceKey(model.modelName, relation.relationName)),
        name,
        onVariant,
        indexToAdd: onVariant ? withoutVariantScope : index,
      },
    ];
  });
}

function isConditionOf(
  filter: NonNullable<MongoIndex['partialFilterExpression']>,
  variantScope: PolymorphicIndexScope | undefined,
): boolean {
  return (
    variantScope !== undefined &&
    Object.keys(filter).length === 1 &&
    Object.hasOwn(filter, variantScope.discriminatorField) &&
    filter[variantScope.discriminatorField] === variantScope.discriminatorValue
  );
}

/** Why the index does not serve the relation, or undefined when it does. An index whose only filter is the condition of the variant that declares the relation holds every document the relation can look for. */
function notServingReasonOf(
  { index, hasOtherCollation, variantScope }: AcceptedIndex,
  relation: IndexableRelation,
): NotServingReason | undefined {
  const beginsWithRelationFields = relation.storedFields.every(
    (field, position) => index.keys[position]?.field === field,
  );
  if (!beginsWithRelationFields) return 'fields';
  const isHashedOnOneField = index.keys.length === 1 && index.keys[0]?.direction === 'hashed';
  const hasOnlyOrderedKeys = index.keys.every(
    ({ field, direction }) => (direction === 1 || direction === -1) && !isWildcardKey(field),
  );
  if (!isHashedOnOneField && !hasOnlyOrderedKeys) return 'keyKind';
  if (index.sparse) return 'sparse';
  const filter = index.partialFilterExpression;
  if (filter !== undefined && !isConditionOf(filter, relation.variantScope)) {
    return isConditionOf(filter, variantScope) ? 'variant' : 'filter';
  }
  return hasOtherCollation ? 'collation' : undefined;
}

function beginsWith(fields: readonly string[], start: readonly string[]): boolean {
  return start.every((field, position) => fields[position] === field);
}

function acceptedIndexes(
  checkedModels: readonly ModelWithCheckedIndexes[],
): readonly AcceptedIndex[] {
  const collationByCollection = collationsByCollection(checkedModels.map(({ model }) => model));
  return checkedModels.flatMap(({ model, collection, variantScope, indexes }) => {
    const collectionCollation = collationByCollection.get(collection);
    return indexes.flatMap((checked, position): AcceptedIndex[] =>
      checked.kind === 'accepted'
        ? [
            {
              key: { kind: 'index', model: model.modelName, position },
              index: checked.index,
              hasOtherCollation: !collationsMatch(
                effectiveCollation(checked.index.collation, collectionCollation),
                effectiveCollation(undefined, collectionCollation),
              ),
              variantScope,
            },
          ]
        : [],
    );
  });
}

/** The indexes to add for the relations that no written index serves. Relations with the most fields come first, so that a longer index also serves the relations on its leading fields. */
function relationIndexesToAdd(
  relations: readonly IndexableRelation[],
  accepted: readonly AcceptedIndex[],
): readonly RelationIndex[] {
  const longestFirst = [...relations].sort(
    (a, b) =>
      b.storedFields.length - a.storedFields.length ||
      Number(b.choice !== undefined) - Number(a.choice !== undefined),
  );
  const toAdd: { relation: IndexableRelation; servedRelations: IndexableRelation[] }[] = [];
  for (const relation of longestFirst) {
    if (accepted.some((index) => notServingReasonOf(index, relation) === undefined)) continue;
    const serving = toAdd.find((other) =>
      beginsWith(other.relation.storedFields, relation.storedFields),
    );
    if (serving === undefined) toAdd.push({ relation, servedRelations: [relation] });
    else serving.servedRelations.push(relation);
  }
  return toAdd;
}

function decideRelationIndexes(
  checkedModels: readonly ModelWithCheckedIndexes[],
  choices: RelationIndexChoices,
  indexByDefault: boolean,
): {
  readonly added: readonly IndexableRelation[];
  readonly refusals: readonly RelationIndexRefusal[];
} {
  const accepted = acceptedIndexes(checkedModels);
  const listFields = listFieldsOfEachModel(checkedModels);
  const candidates = checkedModels
    .flatMap((checked) => indexableRelations(checked, listFields, choices))
    .filter(({ choice }) => choice ?? indexByDefault);
  const toAdd = relationIndexesToAdd(candidates, accepted);
  const added = new Set<IndexableRelation>();
  const refusals: RelationIndexRefusal[] = [];
  toAdd.forEach(({ relation, servedRelations }, position) => {
    const { name, collection, storedFields } = relation;
    const holder = accepted.find(({ index }) => index.name === name);
    const takenBy =
      holder?.key ??
      toAdd.slice(0, position).find((earlier) => earlier.relation.name === name)?.relation.key;
    if (takenBy === undefined) {
      added.add(relation);
      return;
    }
    for (const refused of servedRelations) {
      if (refused.storedFields.length !== storedFields.length) continue;
      refusals.push({
        kind: 'relationIndexNameTaken',
        key: refused.key,
        collection,
        name,
        takenBy,
        takenByUnique: holder?.index.unique === true,
        notServingReason: holder === undefined ? undefined : notServingReasonOf(holder, refused),
        localFields: refused.localFields,
        suggestedIndexName: [
          ...(refused.onVariant ? [refused.key.model] : []),
          ...refused.localFields,
          'lookup',
        ].join('_'),
      });
    }
  });
  return { added: candidates.filter((relation) => added.has(relation)), refusals };
}

function byCollection(
  checkedModels: readonly ModelWithCheckedIndexes[],
): ReadonlyMap<string, readonly ModelWithCheckedIndexes[]> {
  const grouped = new Map<string, ModelWithCheckedIndexes[]>();
  for (const checked of checkedModels) {
    const models = grouped.get(checked.collection);
    if (models === undefined) grouped.set(checked.collection, [checked]);
    else models.push(checked);
  }
  return grouped;
}

function controlPoliciesOf(
  checkedModels: readonly ModelWithCheckedIndexes[],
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
    message: `Relation "${label}" adds the index "${name}" to collection "${collection}", whose control policy is "tolerated". Prisma creates the index only together with the collection, so db verify fails if the collection already exists without it. In that case, create the index in the database yourself. Then set index: true on the relation to stop this warning, or set index: false to leave the index out.`,
    item: `relation "${label}" (index "${name}" on "${collection}")`,
    summary:
      'relations add an index to a collection whose control policy is "tolerated". Prisma creates such an index only together with its collection, so db verify fails if the collection already exists without it. In that case, create the index in the database yourself. Then set index: true on the relation to stop this warning, or set index: false to leave the index out.',
  };
}

/**
 * Gives each relation that holds the join fields an ascending index on their stored names, in the order written, with MongoDB's default name, such as `authorId_1`. The index covers the whole collection, also when a variant declares the relation.
 *
 * A relation gets none when it says `index: false`, when its only field is stored as `_id`, when some model of the collection stores more than one of its fields as a list, or when another index of the collection serves it. On an `external` or `observed` collection it gets one only when it says `index: true`; on a `tolerated` one it gets it with a warning, unless it says `index: true`. A relation is refused when an index that does not serve it already has the name of its index. `prepareIndexes` calls this after `nameIndexes` and before `mergeRedundantIndexes`; the added indexes come after those a model writes.
 */
export function addRelationIndexes(
  definition: ContractDefinition,
  choices: RelationIndexChoices,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): DefinitionWithRelationIndexes {
  const checkedModels = modelsWithCheckedIndexes(definition, codecLookup, dataTypes);
  const policies = controlPoliciesOf(checkedModels, definition);
  const refusals: RelationIndexRefusal[] = [];
  const warnings: AuthoringWarning[] = [];
  const addedByModel = new Map<string, IndexNode[]>();
  for (const [collection, models] of byCollection(checkedModels)) {
    const policy = collectionControlPolicyOf(collection, policies);
    const indexByDefault = policy === 'managed' || policy === 'tolerated';
    const decided = decideRelationIndexes(models, choices, indexByDefault);
    refusals.push(...decided.refusals);
    for (const relation of decided.added) {
      const { key, indexToAdd, choice } = relation;
      addedByModel.set(key.model, [...(addedByModel.get(key.model) ?? []), indexToAdd]);
      if (policy === 'tolerated' && choice === undefined) {
        warnings.push(toleratedCollectionWarning(relation));
      }
    }
  }
  const withIndexes = (model: ModelNode): ModelNode => {
    const added = addedByModel.get(model.modelName);
    return added === undefined
      ? model
      : { ...model, indexes: [...(model.indexes ?? []), ...added] };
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
