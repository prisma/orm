import type { AuthoringWarning, DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import {
  type CollectionControlPolicies,
  collectionControlPolicyOf,
  DOCUMENT_ID,
  type MongoIndex,
  type PolymorphicIndexScope,
} from '@internal/mongo-contract';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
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
  /** The name for a plain index the user can write for the relation when the index that has the name is unique, since renaming that one would leave its uniqueness unenforced until it is built again; undefined when it is not unique. */
  readonly separateIndexName: string | undefined;
  /** The relation's join fields, by their names in the source. */
  readonly fields: readonly string[];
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
  /** A name for an index the user writes for this relation. It holds the model's name on a variant, whose indexes hold only its own documents, so two variants need two. */
  readonly separateIndexName: string;
  readonly index: IndexNode;
}

interface HeldIndex {
  readonly key: IndexKey;
  readonly index: MongoIndex;
  /** Whether the index compares text by another collation than its collection. */
  readonly hasOtherCollation: boolean;
}

/** An index relations need, declared by the first of them. */
interface ImpliedIndex {
  readonly relation: IndexableRelation;
  /** The relations it serves, the declaring one included. */
  readonly serves: readonly IndexableRelation[];
}

function indexableRelations(checked: CheckedModel): readonly IndexableRelation[] {
  const { model, collection, variantScope } = checked;
  const variantIsRefused = model.base !== undefined && variantScope === undefined;
  if (variantIsRefused) return [];
  const declared = new Set(model.fields.map((field) => field.fieldName));
  // MongoDB cannot index two arrays of one document, so such an index would make writes fail.
  const lists = new Set(
    model.fields.filter((field) => field.many !== false).map((field) => field.fieldName),
  );
  const relations: readonly AuthoredRelationNode[] = model.relations ?? [];
  return relations.flatMap((relation) => {
    if (relation.cardinality !== 'N:1') return [];
    const { localFields } = relation.on;
    if (localFields.length === 0 || !localFields.every((field) => declared.has(field))) return [];
    if (localFields.filter((field) => lists.has(field)).length > 1) return [];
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
        separateIndexName: [
          ...(model.base === undefined ? [] : [model.modelName]),
          ...localFields,
          'lookup',
        ].join('_'),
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

function servesRelation(
  { index, hasOtherCollation }: HeldIndex,
  relation: IndexableRelation,
): boolean {
  if (index.sparse || hasOtherCollation) return false;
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

const DEFAULT_COLLATION_OPTIONS: Readonly<Record<string, unknown>> = {
  strength: 3,
  caseLevel: false,
  numericOrdering: false,
};

/** A collation as text to compare, without the options written with their default. MongoDB stores the locale `simple` as no collation. */
function collationContent(collation: { readonly locale: string } | undefined): string | undefined {
  if (collation === undefined || collation.locale === 'simple') return undefined;
  return canonicalStringify(
    Object.fromEntries(
      Object.entries(collation).filter(
        ([option, value]) => value !== undefined && value !== DEFAULT_COLLATION_OPTIONS[option],
      ),
    ),
  );
}

function heldIndexes(checkedModels: readonly CheckedModel[]): readonly HeldIndex[] {
  const collectionCollation = collationContent(
    checkedModels.find(({ model }) => model.collectionOptions?.collation !== undefined)?.model
      .collectionOptions?.collation,
  );
  return checkedModels.flatMap(({ model, indexes }) =>
    indexes.flatMap((checked, position): HeldIndex[] =>
      checked.kind === 'accepted'
        ? [
            {
              key: { kind: 'index', model: model.modelName, position },
              index: checked.index,
              hasOtherCollation:
                checked.index.collation !== undefined &&
                collationContent(checked.index.collation) !== collectionCollation,
            },
          ]
        : [],
    ),
  );
}

/** The indexes the relations need beside the held ones, longest first, so that one index serves every relation whose fields it begins with. */
function impliedIndexes(
  relations: readonly IndexableRelation[],
  held: readonly HeldIndex[],
): readonly ImpliedIndex[] {
  const longestFirst = [...relations].sort(
    (a, b) =>
      b.storedFields.length - a.storedFields.length ||
      Number(b.choice !== undefined) - Number(a.choice !== undefined),
  );
  const implied: { relation: IndexableRelation; serves: IndexableRelation[] }[] = [];
  for (const relation of longestFirst) {
    if (held.some((index) => servesRelation(index, relation))) continue;
    const serving = implied.find((other) =>
      beginsWith(other.relation.storedFields, relation.storedFields),
    );
    if (serving === undefined) implied.push({ relation, serves: [relation] });
    else serving.serves.push(relation);
  }
  return implied;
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
  const implied = impliedIndexes(candidates, held);
  const added = new Set<IndexableRelation>();
  const refusals: RelationIndexRefusal[] = [];
  implied.forEach(({ relation, serves }, position) => {
    const { name, collection, storedFields } = relation;
    const holder = held.find(({ index }) => index.name === name);
    const takenBy =
      holder?.key ??
      implied.slice(0, position).find((earlier) => earlier.relation.name === name)?.relation.key;
    if (takenBy === undefined) {
      added.add(relation);
      return;
    }
    for (const refused of serves) {
      if (refused.storedFields.length !== storedFields.length) continue;
      refusals.push({
        kind: 'relationIndexNameTaken',
        key: refused.key,
        collection,
        name,
        takenBy,
        separateIndexName: holder?.index.unique ? refused.separateIndexName : undefined,
        fields: refused.localFields,
      });
    }
  });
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
 * A relation gets none when it says `index: false`, when its only field is stored as `_id`, when more than one of its fields is a list, or when another index of the collection serves it. On an `external` or `observed` collection it gets one only when it says `index: true`; on a `tolerated` one it gets it with a warning, unless it says `index: true`. A relation whose index name an index that does not serve it already has is refused. The Prisma 8 authoring sources call this after `nameIndexes` and before `mergeRedundantIndexes`; the added indexes come after those a model writes.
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

/** An index that relations no index serves need, with its fields by their names in the schema. */
export interface MissingRelationIndex {
  /** The model that declares the fields. */
  readonly model: string;
  readonly fields: readonly string[];
  readonly relations: readonly RelationKey[];
}

/** The indexes that would serve each relation no index serves, by the rule `addRelationIndexes` adds them, for a source that describes a database and adds none itself. */
export function missingRelationIndexesOf(
  definition: ContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): readonly MissingRelationIndex[] {
  const checkedModels = checkedModelsOf(definition, codecLookup, dataTypes);
  return [...byCollection(checkedModels).values()].flatMap((models) => {
    const relations = models.flatMap(indexableRelations);
    const inWrittenOrder = (a: IndexableRelation, b: IndexableRelation) =>
      relations.indexOf(a) - relations.indexOf(b);
    return [...impliedIndexes(relations, heldIndexes(models))]
      .sort((a, b) => inWrittenOrder(a.relation, b.relation))
      .map(({ relation, serves }) => ({
        model: relation.key.model,
        fields: relation.localFields,
        relations: [...serves].sort(inWrittenOrder).map(({ key }) => key),
      }));
  });
}
