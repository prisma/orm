import type { ContractReferenceRelation, ContractRelation } from '@internal/contract/types';
import type { PslAttributeArgument, PslField } from '@internal/framework-components/psl-ast';
import { escapePslString } from '@internal/sql-contract/data-type-support';
import { defaultForeignKeyIndex } from '@internal/sql-contract/foreign-key-materialization';
import type {
  ForeignKey,
  Index,
  IndexInput,
  ReferentialAction,
} from '@internal/sql-contract/types';
import { parseNaming } from '@internal/sql-schema-ir/naming';
import { assertDefined } from '@internal/utils/assertions';
import { ifDefined } from '@internal/utils/defined';
import { buildAttribute, namedArg, SYNTHETIC_SPAN } from '../psl-build/psl-literals';
import {
  crossReferenceCoordinate,
  type IndexedModel,
  isStoredInTable,
  type ModelWithTable,
  modelCoordinate,
  type VariantInfo,
} from './contract-model-index';
import {
  refuseBackRelationWithoutOwningRelation,
  refuseManyToManyJoinedDifferently,
  refuseManyToManyWithoutJunctionRelation,
  refuseRelationToOtherContractSpace,
  refuseRelationWithoutJoin,
  refuseSecondBackRelation,
  refuseToOneRelationWithoutForeignKey,
  refuseUnnamedForeignKeyBacking,
  refuseUnwritableName,
} from './refusals';

const PSL_REFERENTIAL_ACTIONS: Readonly<Record<ReferentialAction, string>> = {
  noAction: 'NoAction',
  restrict: 'Restrict',
  cascade: 'Cascade',
  setNull: 'SetNull',
  setDefault: 'SetDefault',
};

/** One relation of one model, resolved against the models it connects. */
export interface ModelRelation {
  readonly owner: IndexedModel;
  readonly fieldName: string;
  readonly relation: ContractReferenceRelation;
  readonly targetCoordinate: string;
}

function isReferenceRelation(relation: ContractRelation): relation is ContractReferenceRelation {
  return 'on' in relation && relation.on !== undefined;
}

export function collectRelations(models: readonly IndexedModel[]): readonly ModelRelation[] {
  const entries: ModelRelation[] = [];
  for (const owner of models) {
    for (const [fieldName, relation] of Object.entries(owner.model.relations)) {
      if (!isReferenceRelation(relation)) refuseRelationWithoutJoin(owner.name, fieldName);
      entries.push({
        owner,
        fieldName,
        relation,
        targetCoordinate: crossReferenceCoordinate(relation.to),
      });
    }
  }
  return entries;
}

/** A relation whose local fields carry the foreign key — the side `@relation(fields:…)` goes on. */
export function isOwningRelation(entry: ModelRelation): boolean {
  return entry.relation.cardinality === 'N:1';
}

export function relationKey(entry: ModelRelation): string {
  return JSON.stringify([entry.owner.namespaceId, entry.owner.name, entry.fieldName]);
}

/** The relation name a pair is pinned with when the model pair carries more than one relation. */
export function relationName(entry: ModelRelation): string {
  return `${entry.owner.name}_${entry.fieldName}`;
}

function columnsIn(model: IndexedModel, fieldNames: readonly string[]): readonly string[] {
  return fieldNames.map((fieldName) => model.storage.fields[fieldName]?.column ?? fieldName);
}

function columnsOf(entry: ModelRelation, fieldNames: readonly string[]): readonly string[] {
  return columnsIn(entry.owner, fieldNames);
}

function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** The foreign key that backs an owning relation. */
export function foreignKeyFor(entry: ModelRelation, target: IndexedModel): ForeignKey | undefined {
  if (!isStoredInTable(entry.owner)) return undefined;
  const localColumns = columnsOf(entry, entry.relation.on.localFields);
  const targetColumns = columnsIn(target, entry.relation.on.targetFields);
  return entry.owner.table.foreignKeys.find(
    (fk) =>
      fk.target.spaceId === undefined &&
      fk.target.tableName === target.sourceName &&
      fk.target.namespaceId === target.namespaceId &&
      sameColumns(fk.source.columns, localColumns) &&
      sameColumns(fk.target.columns, targetColumns),
  );
}

/**
 * The owning relation on `target` that pairs with a back-relation `entry`: the
 * one pointing back at `entry`'s model over the same columns of both. The
 * back-relation's target fields name fields of the target model, so they are
 * resolved to columns through the candidate's own model, not through the
 * back-relation's.
 */
export function owningPartner(
  entry: ModelRelation,
  relationsByModel: ReadonlyMap<string, readonly ModelRelation[]>,
): ModelRelation | undefined {
  const ownerCoordinate = modelCoordinate(entry.owner.namespaceId, entry.owner.name);
  return relationsByModel
    .get(entry.targetCoordinate)
    ?.find(
      (candidate) =>
        isOwningRelation(candidate) &&
        candidate.targetCoordinate === ownerCoordinate &&
        sameColumns(
          columnsOf(candidate, candidate.relation.on.localFields),
          columnsIn(candidate.owner, entry.relation.on.targetFields),
        ) &&
        sameColumns(
          columnsIn(entry.owner, candidate.relation.on.targetFields),
          columnsOf(entry, entry.relation.on.localFields),
        ),
    );
}

/**
 * The junction-side relation that points back at the parent of a many-to-many
 * relation — the one whose columns are the junction's parent columns.
 */
export function junctionParentRelation(
  entry: ModelRelation,
  relationsByModel: ReadonlyMap<string, readonly ModelRelation[]>,
): ModelRelation | undefined {
  const through = entry.relation.through;
  if (through === undefined) return undefined;
  const ownerCoordinate = modelCoordinate(entry.owner.namespaceId, entry.owner.name);
  for (const [, relations] of relationsByModel) {
    for (const candidate of relations) {
      if (
        !isStoredInTable(candidate.owner) ||
        candidate.owner.sourceName !== through.table ||
        candidate.owner.namespaceId !== through.namespaceId ||
        candidate.targetCoordinate !== ownerCoordinate ||
        !isOwningRelation(candidate)
      ) {
        continue;
      }
      if (
        sameColumns(columnsOf(candidate, candidate.relation.on.localFields), through.parentColumns)
      ) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * Whether the PSL source, reading a many-to-many list field through the relations of its junction, gives it the join it has: `parent` leads to the field's own model, and another relation of the junction to its target. A table's columns are read in the order of its primary key, which the junction has to reference in full. A view has none, so its columns are read as the junction's relation names them. The junction's primary key has exactly the columns of both relations, which they share only when a view is on either side.
 */
export function junctionReadsBack(
  entry: ModelRelation,
  parent: ModelRelation,
  target: IndexedModel,
  relationsByModel: ReadonlyMap<string, readonly ModelRelation[]>,
): boolean {
  const { through, on } = entry.relation;
  if (
    through === undefined ||
    !sameColumns(
      columnsIn(entry.owner, parent.relation.on.targetFields),
      columnsOf(entry, on.localFields),
    )
  ) {
    return false;
  }
  const junction = modelCoordinate(parent.owner.namespaceId, parent.owner.name);
  const junctionKey = isStoredInTable(parent.owner)
    ? (parent.owner.table.primaryKey?.columns ?? [])
    : [];
  return (relationsByModel.get(junction) ?? []).some((child) => {
    if (
      child === parent ||
      !isOwningRelation(child) ||
      child.targetCoordinate !== entry.targetCoordinate
    ) {
      return false;
    }
    const local = columnsOf(child, child.relation.on.localFields);
    const referenced = columnsIn(target, child.relation.on.targetFields);
    const read = isStoredInTable(target) ? (target.table.primaryKey?.columns ?? []) : referenced;
    const joined = [...through.parentColumns, ...local];
    const columns = new Set(joined);
    const mayShareColumns = !isStoredInTable(target) || !isStoredInTable(entry.owner);
    return (
      junctionKey.length === columns.size &&
      junctionKey.every((column) => columns.has(column)) &&
      (mayShareColumns || columns.size === joined.length) &&
      read.length === referenced.length &&
      sameColumns(read, through.targetColumns) &&
      sameColumns(
        read.flatMap((column) => local[referenced.indexOf(column)] ?? []),
        through.childColumns,
      )
    );
  });
}

/**
 * The `index` argument of an owning relation. Every index the contract carries is written as its own `@@index`, and `contract emit` derives a backing index for a relation and drops it again beside an identical index or a key on its columns. So the argument is `false` for a foreign key nothing backs, the written name of an index the derived one would not match, and absent otherwise.
 */
function relationIndexArgument(
  entry: ModelRelation,
  owner: ModelWithTable,
  foreignKey: ForeignKey,
): string | undefined {
  const backing = foreignKey.index;
  if (backing === undefined) return 'false';
  const { table } = owner;
  const columns = foreignKey.source.columns;
  const derived = defaultForeignKeyIndex(owner.sourceName, columns, {
    indexes: table.indexes.map(indexInputOf),
    uniques: table.uniques,
    primaryKey: table.primaryKey,
  });
  if (derived !== undefined && JSON.stringify(derived) === JSON.stringify(backing)) {
    return undefined;
  }
  const name = backingObjectName(table, backing);
  if (name === undefined) refuseUnnamedForeignKeyBacking(owner.name, entry.fieldName);
  return `"${escapePslString(name)}"`;
}

function indexInputOf(index: Index): IndexInput {
  const shape = {
    naming: parseNaming(index.name, index.prefix),
    where: index.where,
    unique: index.unique,
    type: index.type,
    options: index.options,
  };
  return index.expression !== undefined
    ? { ...shape, expression: index.expression }
    : { ...shape, columns: index.columns ?? [] };
}

/** The name the printed source gives what backs a foreign key: the written name of an index, unless another index shares it, or the name of the primary key or of the unique constraint with the stored columns. */
function backingObjectName(
  table: ModelWithTable['table'],
  backing: NonNullable<ForeignKey['index']>,
): string | undefined {
  if ('name' in backing) {
    const index = table.indexes.find((candidate) => candidate.name === backing.name);
    if (index === undefined) return backing.name;
    const written = index.prefix ?? index.name;
    const ambiguous = table.indexes.some(
      (other) => other !== index && (other.prefix ?? other.name) === written,
    );
    return ambiguous ? index.name : written;
  }
  if ('primaryKey' in backing) return table.primaryKey?.name;
  return table.uniques.find((unique) => sameColumns(unique.columns, backing.unique))?.name;
}

/** The PSL field one relation is written as. */
function buildRelationField(input: {
  readonly entry: ModelRelation;
  readonly target: IndexedModel;
  readonly name: string | undefined;
  /** The owner shares its base's table, so the PSL source lowers no foreign key for it. */
  readonly ownerIsSingleTableVariant: boolean;
}): PslField {
  const { entry, target, name } = input;
  const { relation } = entry;
  const typeNamespaceId =
    target.namespaceId === entry.owner.namespaceId ? undefined : target.namespaceId;

  const args: PslAttributeArgument[] = [];
  if (name !== undefined) {
    args.push(namedArg('name', `"${escapePslString(name)}"`));
  }

  const joinArguments = [
    namedArg('fields', `[${relation.on.localFields.join(', ')}]`),
    namedArg('references', `[${relation.on.targetFields.join(', ')}]`),
  ];
  const { owner } = entry;
  const canHaveForeignKey = isStoredInTable(owner) && isStoredInTable(target);
  if (relation.cardinality === 'N:1' && (input.ownerIsSingleTableVariant || !canHaveForeignKey)) {
    args.push(...joinArguments);
  } else if (relation.cardinality === 'N:1' && canHaveForeignKey) {
    const foreignKey = foreignKeyFor(entry, target);
    if (foreignKey === undefined) {
      refuseToOneRelationWithoutForeignKey(entry.owner.name, entry.fieldName);
    }
    args.push(...joinArguments);
    if (foreignKey.onDelete !== undefined) {
      args.push(namedArg('onDelete', PSL_REFERENTIAL_ACTIONS[foreignKey.onDelete]));
    }
    if (foreignKey.onUpdate !== undefined) {
      args.push(namedArg('onUpdate', PSL_REFERENTIAL_ACTIONS[foreignKey.onUpdate]));
    }
    if (foreignKey.name !== undefined) {
      args.push(namedArg('map', `"${escapePslString(foreignKey.name)}"`));
    }
    const indexArgument = relationIndexArgument(entry, owner, foreignKey);
    if (indexArgument !== undefined) {
      args.push(namedArg('index', indexArgument));
    }
  }

  const list = relation.cardinality === '1:N' || relation.cardinality === 'N:M';
  const optional =
    !list &&
    (relation.cardinality === '1:1' || relation.cardinality === 'N:1') &&
    relation.nullable === true;

  return {
    kind: 'field',
    name: entry.fieldName,
    typeName: target.name,
    ...ifDefined('typeNamespaceId', typeNamespaceId),
    optional,
    list,
    attributes: args.length > 0 ? [buildAttribute('field', 'relation', args)] : [],
    span: SYNTHETIC_SPAN,
  };
}

/** The relations of each model, keyed by the model's coordinate. */
export function relationsByModel(
  relations: readonly ModelRelation[],
): ReadonlyMap<string, readonly ModelRelation[]> {
  const byModel = new Map<string, ModelRelation[]>();
  for (const entry of relations) {
    const key = modelCoordinate(entry.owner.namespaceId, entry.owner.name);
    const bucket = byModel.get(key) ?? [];
    bucket.push(entry);
    byModel.set(key, bucket);
  }
  return byModel;
}

/**
 * The relation names to pin. A pair needs one when either of its models
 * carries more than one relation to the other; a many-to-many list field
 * additionally pins the junction-side relation it travels through, so that
 * relation is named too.
 */
export function resolvePinnedRelations(
  relations: readonly ModelRelation[],
  relationsByModel: ReadonlyMap<string, readonly ModelRelation[]>,
): ReadonlySet<string> {
  const pairCounts = new Map<string, number>();
  for (const entry of relations) {
    const key = JSON.stringify([
      modelCoordinate(entry.owner.namespaceId, entry.owner.name),
      entry.targetCoordinate,
    ]);
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  const ambiguous = (entry: ModelRelation): boolean => {
    const ownerCoordinate = modelCoordinate(entry.owner.namespaceId, entry.owner.name);
    const forward = pairCounts.get(JSON.stringify([ownerCoordinate, entry.targetCoordinate])) ?? 0;
    const backward = pairCounts.get(JSON.stringify([entry.targetCoordinate, ownerCoordinate])) ?? 0;
    return forward > 1 || backward > 1;
  };

  const pinned = new Set<string>();
  for (const entry of relations) {
    if (!ambiguous(entry)) continue;
    const owning = isOwningRelation(entry)
      ? entry
      : entry.relation.cardinality === 'N:M'
        ? junctionParentRelation(entry, relationsByModel)
        : owningPartner(entry, relationsByModel);
    if (owning !== undefined) {
      pinned.add(relationKey(owning));
    }
  }
  return pinned;
}

/**
 * Relation fields in the order their foreign keys appear in storage, which a written contract holds by name and then by content. A relation that owns no foreign key keeps its place at the end. The order of the printed fields does not reach a hash: the family orders the `foreignKeys` the PSL source derives by name, whatever order they are derived in.
 */
function orderedByForeignKey(
  entry: IndexedModel,
  relations: readonly ModelRelation[],
): readonly ModelRelation[] {
  if (!isStoredInTable(entry)) return relations;
  const positions = new Map<ModelRelation, number>();
  for (const relation of relations) {
    const target = relation.relation.on.localFields.map(
      (fieldName) => relation.owner.storage.fields[fieldName]?.column ?? fieldName,
    );
    const position = entry.table.foreignKeys.findIndex(
      (fk) =>
        fk.source.columns.length === target.length &&
        fk.source.columns.every((column, index) => column === target[index]),
    );
    positions.set(
      relation,
      isOwningRelation(relation) && position >= 0 ? position : relations.length,
    );
  }
  return [...relations].sort((a, b) => (positions.get(a) ?? 0) - (positions.get(b) ?? 0));
}

/**
 * The relation fields of one model, in the order of its foreign keys. Each foreign key an owning
 * relation travels is added to `travelledForeignKeys`.
 */
export function buildRelationFields(input: {
  readonly entry: IndexedModel;
  readonly variant: VariantInfo | undefined;
  readonly relations: readonly ModelRelation[];
  readonly relationsByModel: ReadonlyMap<string, readonly ModelRelation[]>;
  readonly modelsByCoordinate: ReadonlyMap<string, IndexedModel>;
  readonly pinned: ReadonlySet<string>;
  readonly travelledForeignKeys: Set<ForeignKey>;
}): readonly PslField[] {
  const fields: PslField[] = [];
  const pairedWith = new Map<ModelRelation, ModelRelation>();
  for (const modelRelation of orderedByForeignKey(input.entry, input.relations)) {
    refuseUnwritableName('field', modelRelation.fieldName);
    const target = relationTarget(modelRelation, input.modelsByCoordinate);
    const junctionRelation =
      modelRelation.relation.cardinality === 'N:M'
        ? junctionParentRelation(modelRelation, input.relationsByModel)
        : undefined;
    if (modelRelation.relation.cardinality === 'N:M' && junctionRelation === undefined) {
      refuseManyToManyWithoutJunctionRelation(modelRelation.owner.name, modelRelation.fieldName);
    }
    if (
      junctionRelation !== undefined &&
      !junctionReadsBack(modelRelation, junctionRelation, target, input.relationsByModel)
    ) {
      refuseManyToManyJoinedDifferently({
        modelName: modelRelation.owner.name,
        fieldName: modelRelation.fieldName,
        junctionModel: junctionRelation.owner.name,
        targetModel: target.name,
      });
    }
    const owning = isOwningRelation(modelRelation)
      ? modelRelation
      : modelRelation.relation.cardinality === 'N:M'
        ? junctionRelation
        : owningPartner(modelRelation, input.relationsByModel);
    if (owning === undefined) {
      refuseBackRelationWithoutOwningRelation({
        modelName: modelRelation.owner.name,
        fieldName: modelRelation.fieldName,
        targetModel: target.name,
      });
    }
    if (!isOwningRelation(modelRelation) && junctionRelation === undefined) {
      const pairedBefore = pairedWith.get(owning);
      pairedWith.set(owning, modelRelation);
      if (
        pairedBefore !== undefined &&
        !(isStoredInTable(modelRelation.owner) && isStoredInTable(target))
      ) {
        refuseSecondBackRelation({
          modelName: modelRelation.owner.name,
          fieldName: modelRelation.fieldName,
          firstFieldName: pairedBefore.fieldName,
        });
      }
    }
    const name = input.pinned.has(relationKey(owning)) ? relationName(owning) : undefined;
    if (isOwningRelation(modelRelation)) {
      const foreignKey = foreignKeyFor(modelRelation, target);
      if (foreignKey !== undefined) input.travelledForeignKeys.add(foreignKey);
    }
    fields.push(
      buildRelationField({
        entry: modelRelation,
        target,
        name,
        ownerIsSingleTableVariant: input.variant?.singleTable === true,
      }),
    );
  }
  return fields;
}

/**
 * The model a relation points at. A relation into another contract space is
 * refused: the printer does not write one yet.
 */
function relationTarget(
  entry: ModelRelation,
  modelsByCoordinate: ReadonlyMap<string, IndexedModel>,
): IndexedModel {
  const { to } = entry.relation;
  refuseRelationToOtherContractSpace({
    modelName: entry.owner.name,
    fieldName: entry.fieldName,
    targetModel: to.model,
    space: to.space,
  });
  const target = modelsByCoordinate.get(entry.targetCoordinate);
  assertDefined(
    target,
    `relation "${entry.owner.name}.${entry.fieldName}" targets model "${to.namespace}.${to.model}", which the contract does not declare`,
  );
  return target;
}
