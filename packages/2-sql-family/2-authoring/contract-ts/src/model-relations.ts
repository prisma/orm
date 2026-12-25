import {
  type ContractRelation,
  type ContractRelationThrough,
  crossRef,
} from '@internal/contract/types';
import { resolveToOneRelationNullable } from '@internal/contract-authoring';
import type { ForeignKeyAuthoringInput } from '@internal/sql-contract/family-wiring';
import { joinsSameColumns } from '@internal/sql-contract/family-wiring';
import { indexColumnName } from '@internal/sql-schema-ir/naming';
import { invariant } from '@internal/utils/assertions';
import type { RelationNode, ViewModelNode } from './contract-definition';
import { contractError } from './contract-errors';
import {
  assertKnownTargetModel,
  assertTargetTableMatches,
  isViewModelNode,
  type ModelLookups,
  modelNamespaceId,
  sourceNameOf,
  type TableOrViewModelNode,
} from './model-references';
import { type NameSite, writeNamedEntry } from './named-entries';
import { requiredOverNullableMessage } from './to-one-nullability-message';

function hasSameColumns(joined: readonly string[], columns: readonly string[]): boolean {
  const names = new Set(joined);
  return columns.length === names.size && columns.every((column) => names.has(column));
}

/** Whether the model declares a foreign key for the relation: one on the columns it joins on, to its target. A key with `constraint: false` is none. A relation to another contract space holds field names on its target side and the key holds column names, so there only the local columns are compared. */
function hasForeignKey(
  relation: RelationNode,
  targetNamespaceId: string,
  foreignKeys: readonly ForeignKeyAuthoringInput[],
): boolean {
  const { parentColumns, childColumns } = relation.on;
  const joinsThe = (source: readonly string[], target: readonly string[]): boolean =>
    relation.spaceId === undefined
      ? joinsSameColumns({ local: parentColumns, target: childColumns }, { local: source, target })
      : hasSameColumns(parentColumns, source);
  return foreignKeys.some(
    ({ constraint, source, target }) =>
      constraint &&
      target.spaceId === relation.spaceId &&
      target.namespaceId === targetNamespaceId &&
      (relation.toTable === undefined || target.tableName === relation.toTable) &&
      joinsThe(source.columns, target.columns),
  );
}

/** The nullability a to-one relation states, refused when its fields contradict it. A relation without a foreign key may be optional over required fields, since nothing guarantees the related row. */
function toOneRelationNullable(
  semanticModel: TableOrViewModelNode,
  relation: RelationNode,
  targetNamespaceId: string,
  foreignKeys: readonly ForeignKeyAuthoringInput[],
): boolean {
  const location = `Relation "${semanticModel.modelName}.${relation.fieldName}"`;
  if (relation.nullable === undefined) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `${location} with cardinality "${relation.cardinality}" must state whether it is nullable`,
      {
        meta: {
          modelName: semanticModel.modelName,
          relationName: relation.fieldName,
          reason: 'to-one-nullability-missing',
        },
      },
    );
  }
  const localColumns = relation.on.parentColumns;
  const { contradiction } = resolveToOneRelationNullable({
    declaredNullable: relation.nullable,
    localFieldNullability: semanticModel.fields
      .filter((field) => localColumns.includes(field.columnName))
      .map((field) => field.nullable),
    ownsReference: relation.cardinality === 'N:1',
  });
  if (contradiction === 'declared-optional') {
    if (!hasForeignKey(relation, targetNamespaceId, foreignKeys)) return true;
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `${location} is optional but every local field it joins on is required, and its foreign key guarantees the related row. Make the relation required, make a field it joins on optional, or remove the foreign key.`,
      {
        meta: {
          modelName: semanticModel.modelName,
          relationName: relation.fieldName,
          reason: 'to-one-nullability-mismatch',
        },
      },
    );
  }
  if (contradiction !== undefined) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      relation.cardinality === 'N:1'
        ? requiredOverNullableMessage(location)
        : `${location} is required but does not own the foreign key, so nothing in storage guarantees the related row exists`,
      {
        meta: {
          modelName: semanticModel.modelName,
          relationName: relation.fieldName,
          reason: 'to-one-nullability-mismatch',
        },
      },
    );
  }
  return relation.nullable;
}

function uniqueColumnSets(model: TableOrViewModelNode): readonly (readonly string[])[] {
  if (isViewModelNode(model)) return (model.uniqueKeys ?? []).map((key) => key.columns);
  return [
    ...(model.id !== undefined ? [model.id.columns] : []),
    ...(model.uniques ?? []).map((unique) => unique.columns),
    ...(model.indexes ?? []).flatMap((index) =>
      index.unique === true && index.columns !== undefined && index.where === undefined
        ? [index.columns.map(indexColumnName)]
        : [],
    ),
  ];
}

function assertHasOneKeyUnique(
  semanticModel: TableOrViewModelNode,
  relation: RelationNode,
  targetModel: TableOrViewModelNode,
  targetFields: readonly string[],
): void {
  const unique = uniqueColumnSets(targetModel).some((columns) =>
    hasSameColumns(relation.on.childColumns, columns),
  );
  if (unique) return;
  const fix = isViewModelNode(targetModel)
    ? `The model is read from the view "${targetModel.viewName}". If the view's SQL guarantees that no two rows share the values of these fields, state a unique key over exactly them, in TypeScript with .unique() or \`uniques\`; nothing checks it. Otherwise`
    : 'Add a unique constraint over exactly those fields, or';
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Relation "${semanticModel.modelName}.${relation.fieldName}" is one-to-one, but the fields ${targetFields.map((name) => `"${name}"`).join(', ')} of model "${targetModel.modelName}" are not unique. ${fix} make "${relation.fieldName}" a hasMany relation.`,
    {
      meta: {
        modelName: semanticModel.modelName,
        relationName: relation.fieldName,
        targetModel: targetModel.modelName,
        fields: targetFields,
        reason: 'has-one-key-not-unique',
      },
    },
  );
}

function buildThroughDescriptor(
  through: NonNullable<RelationNode['through']>,
  { tableNamespaceByName, modelsByCoordinate, defaultNamespaceId }: ModelLookups,
  targetModel: TableOrViewModelNode,
  modelName: string,
  fieldName: string,
): ContractRelationThrough {
  // Junction table names are unique per namespace, not globally. Prefer the
  // junction's own declared namespace (carried on the through node); fall back to
  // the target's default namespace. Resolving by bare table name would pick the
  // wrong namespace when the same junction table name exists in two namespaces.
  const junctionNamespaceId = through.namespaceId ?? defaultNamespaceId;
  const junctionView = [...modelsByCoordinate.values()].find(
    (model) =>
      isViewModelNode(model) &&
      model.viewName === through.table &&
      modelNamespaceId(model, defaultNamespaceId) === junctionNamespaceId,
  );
  if (junctionView !== undefined) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `Relation "${modelName}.${fieldName}" goes through model "${junctionView.modelName}", which is read from view "${through.table}". The junction of a many-to-many relation is a table.`,
      { meta: { modelName, relationName: fieldName, reason: 'junction-is-view' } },
    );
  }
  if (!tableNamespaceByName.has(through.table)) {
    throw contractError(
      'CONTRACT.MODEL_UNKNOWN',
      `buildSqlContractFromDefinition: junction table "${through.table}" for relation "${modelName}.${fieldName}" is not a declared model.`,
      { meta: { sourceModel: modelName, relationName: fieldName, junctionTable: through.table } },
    );
  }
  return {
    table: through.table,
    namespaceId: junctionNamespaceId,
    parentColumns: through.parentColumns,
    childColumns: through.childColumns,
    targetColumns:
      through.targetColumns ?? targetColumnsForJunction(targetModel, modelName, fieldName),
  };
}

/** The order of a view's unique keys, and of the columns in one, means nothing, so neither may decide which columns a junction joins. */
function assertOneColumnIdentifiesARow(
  view: ViewModelNode,
  modelName: string,
  fieldName: string,
): void {
  const keys = view.uniqueKeys ?? [];
  if (keys.length === 0 || (keys.length === 1 && keys[0]?.columns.length === 1)) return;
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Many-to-many relation "${modelName}.${fieldName}" goes to model "${view.modelName}", which is read from view "${view.viewName}" with ${keys.length === 1 ? 'a unique key on several columns' : 'several unique keys'}. The order of a view's keys and of their columns means nothing, so it is not known which columns the junction joins. Give the view exactly one unique key, on one column, or relate the two models through a model of the junction table.`,
    {
      meta: {
        modelName,
        relationName: fieldName,
        targetModel: view.modelName,
        reason: 'junction-target-key-ambiguous',
      },
    },
  );
}

function targetColumnsForJunction(
  targetModel: TableOrViewModelNode,
  modelName: string,
  fieldName: string,
): readonly string[] {
  if (isViewModelNode(targetModel))
    assertOneColumnIdentifiesARow(targetModel, modelName, fieldName);
  const primaryKeyColumns = isViewModelNode(targetModel) ? undefined : targetModel.id?.columns;
  if (primaryKeyColumns && primaryKeyColumns.length > 0) {
    return primaryKeyColumns;
  }
  const uniques = isViewModelNode(targetModel) ? targetModel.uniqueKeys : targetModel.uniques;
  const firstUnique = uniques?.find((u) => u.columns.length > 0);
  if (firstUnique) {
    return firstUnique.columns;
  }
  throw contractError(
    'CONTRACT.IDENTITY_INVALID',
    `M:N target model "${targetModel.modelName}" (relation field "${fieldName}") has no primary id or unique key to derive junction targetColumns.`,
    { meta: { modelName: targetModel.modelName, reason: 'no-key-for-junction-target-columns' } },
  );
}

/** The field of `model` that maps a relation's join column. A relation joins on fields, so a column no field maps is refused. */
function joinFieldOf(
  owner: TableOrViewModelNode,
  relation: RelationNode,
  model: TableOrViewModelNode,
  columnToField: ReadonlyMap<string, string>,
  column: string,
): string {
  const field = columnToField.get(column);
  if (field !== undefined) return field;
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Relation "${owner.modelName}.${relation.fieldName}" joins on column "${column}" of ${isViewModelNode(model) ? 'view' : 'table'} "${sourceNameOf(model)}", which no field of model "${model.modelName}" maps. A relation joins on fields; declare a field for the column.`,
    {
      meta: {
        modelName: owner.modelName,
        relationName: relation.fieldName,
        column,
        reason: 'join-column-not-a-field',
      },
    },
  );
}

/** Lowers a model's relations. `columnToField` maps the model's columns to the fields that hold them, and `foreignKeys` are those the model declares. */
export function lowerRelations(
  semanticModel: TableOrViewModelNode,
  columnToField: ReadonlyMap<string, string>,
  foreignKeys: readonly ForeignKeyAuthoringInput[],
  lookups: ModelLookups,
): Record<string, ContractRelation> {
  const { defaultNamespaceId } = lookups;
  const modelRelations: Record<string, ContractRelation> = {};
  const relationSite: NameSite = { kind: 'relation', modelName: semanticModel.modelName };
  for (const relation of semanticModel.relations ?? []) {
    // Cross-space relations have `spaceId` set — the target model lives in
    // a different contract space, so skip local model lookup and validation.
    if (relation.spaceId !== undefined) {
      const targetNamespaceId = relation.namespaceId ?? defaultNamespaceId;
      const localFields = relation.on.parentColumns.map((col) =>
        joinFieldOf(semanticModel, relation, semanticModel, columnToField, col),
      );
      writeNamedEntry(
        modelRelations,
        relation.fieldName,
        {
          to: crossRef(relation.toModel, targetNamespaceId, relation.spaceId),
          // Cross-space belongsTo relations are always N:1 (the FK-owning side).
          cardinality: 'N:1',
          nullable: toOneRelationNullable(semanticModel, relation, targetNamespaceId, foreignKeys),
          on: {
            localFields,
            // For cross-space targets the lowering carries field names directly
            // (no fieldToColumn map available for the remote model).
            targetFields: relation.on.childColumns,
          },
        },
        relationSite,
      );
      continue;
    }

    const owner = { kind: 'model', modelName: semanticModel.modelName } as const;
    const targetModel = assertKnownTargetModel(
      lookups.modelsByName,
      lookups.modelsByCoordinate,
      owner,
      relation.toModel,
      relation.toNamespaceId,
      'Relation',
    );
    invariant(
      relation.toTable !== undefined,
      `Relation "${semanticModel.modelName}.${relation.fieldName}" is local but carries no target table; only cross-space relations may leave it unset.`,
    );
    assertTargetTableMatches(owner, targetModel, relation.toTable, 'Relation');

    const targetColumnToField = new Map(targetModel.fields.map((f) => [f.columnName, f.fieldName]));

    const to = crossRef(
      relation.toModel,
      relation.toNamespaceId !== undefined && relation.toNamespaceId.length > 0
        ? relation.toNamespaceId
        : modelNamespaceId(targetModel, defaultNamespaceId),
    );
    const joinField = (
      model: TableOrViewModelNode,
      fields: ReadonlyMap<string, string>,
      column: string,
    ): string => joinFieldOf(semanticModel, relation, model, fields, column);
    const on = {
      localFields: relation.on.parentColumns.map((col) =>
        joinField(semanticModel, columnToField, col),
      ),
      // A many-to-many relation names the junction table's columns on its target side.
      targetFields:
        relation.through !== undefined
          ? [...relation.on.childColumns]
          : relation.on.childColumns.map((col) => joinField(targetModel, targetColumnToField, col)),
    };

    if (relation.cardinality === 'N:M') {
      if (!relation.through) {
        throw contractError(
          'CONTRACT.RELATION_INVALID',
          `Relation "${semanticModel.modelName}.${relation.fieldName}" with cardinality "N:M" requires through metadata`,
          {
            meta: {
              modelName: semanticModel.modelName,
              relationName: relation.fieldName,
              reason: 'many-to-many-missing-through',
            },
          },
        );
      }
      writeNamedEntry(
        modelRelations,
        relation.fieldName,
        {
          to,
          cardinality: 'N:M',
          on,
          through: buildThroughDescriptor(
            relation.through,
            lookups,
            targetModel,
            semanticModel.modelName,
            relation.fieldName,
          ),
        },
        relationSite,
      );
    } else if (relation.cardinality === '1:N') {
      writeNamedEntry(
        modelRelations,
        relation.fieldName,
        { to, cardinality: '1:N', on },
        relationSite,
      );
    } else {
      if (relation.cardinality === '1:1') {
        assertHasOneKeyUnique(semanticModel, relation, targetModel, on.targetFields);
      }
      writeNamedEntry(
        modelRelations,
        relation.fieldName,
        {
          to,
          cardinality: relation.cardinality,
          nullable: toOneRelationNullable(semanticModel, relation, to.namespace, foreignKeys),
          on,
        },
        relationSite,
      );
    }
  }
  return modelRelations;
}
