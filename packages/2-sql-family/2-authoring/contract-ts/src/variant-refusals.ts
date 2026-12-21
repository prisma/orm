import { indexColumnName } from '@internal/sql-schema-ir/naming';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import type { ContractDefinition, ModelNode } from './contract-definition';
import { contractError } from './contract-errors';
import { modelNamespaceId } from './model-references';
import type { ColumnDescription, ModelStorage, TableDescription } from './storage-description';

type VariantStorage = Extract<ModelStorage, { kind: 'baseTable' }>;

function columnType(column: ColumnDescription): string {
  const { codecId, typeParams } = column.descriptor;
  return typeParams === undefined || Object.keys(typeParams).length === 0
    ? `"${codecId}"`
    : `"${codecId}" ${canonicalStringify(typeParams)}`;
}

function columnTypeKey(column: ColumnDescription): string {
  return canonicalStringify({
    type: columnType(column),
    many: column.many !== false,
    valueObject: column.valueObject?.reference.entityName,
    enum: column.enumTypeHandle?.enumName,
  });
}

function isAutoincrement(column: ColumnDescription): boolean {
  return column.default?.kind === 'function' && column.default.expression === 'autoincrement()';
}

/**
 * Refuses what a single-table variant cannot store on the table its base model owns: a column whose type differs from the type the table, or an earlier variant of the table, gives it, and an `autoincrement()` default, since the column holds null for the rows of the other models of the table. A definition puts every variant column on the base table, so a column whose first variant gives it another type than the table was declared on the base with that type.
 */
export function assertVariantColumnsFitBaseTable(
  variant: VariantStorage,
  table: TableDescription,
  baseModel: string,
  earlierVariants: readonly VariantStorage[],
): void {
  const { namespaceId, tableName } = table;
  const shared = `shares table "${tableName}" with its base model "${baseModel}" (single-table inheritance)`;
  for (const column of variant.columns) {
    const fieldName = column.site.kind === 'field' ? column.site.fieldName : column.columnName;
    if (isAutoincrement(column)) {
      throw contractError(
        'CONTRACT.VARIANT_SHARED_AUTOINCREMENT',
        `Model "${variant.modelName}" ${shared}, and its field "${fieldName}" has an autoincrement() default. The column holds null for the rows of other models of the table, which a column filled from a sequence cannot; declare the field on the base model, or give the variant a table of its own.`,
        {
          meta: {
            modelName: variant.modelName,
            baseModelName: baseModel,
            namespaceId,
            tableName,
            fieldName,
          },
        },
      );
    }
    const earlier = earlierVariants
      .flatMap((other) =>
        other.columns
          .filter((candidate) => candidate.columnName === column.columnName)
          .map((candidate) => ({ model: other.modelName, column: candidate })),
      )
      .at(0);
    if (earlier !== undefined) {
      if (columnTypeKey(earlier.column) === columnTypeKey(column)) continue;
      throw contractError(
        'CONTRACT.VARIANT_COLUMN_TYPE_CONFLICT',
        `Models "${earlier.model}" and "${variant.modelName}" share table "${tableName}" (single-table inheritance) and give its column "${column.columnName}" different types: ${columnType(earlier.column)} and ${columnType(column)}. A column has one type; give one of the fields a column of its own.`,
        {
          meta: {
            modelName: variant.modelName,
            otherModelName: earlier.model,
            namespaceId,
            tableName,
            columnName: column.columnName,
          },
        },
      );
    }
    const declared = table.columns.find((candidate) => candidate.columnName === column.columnName);
    if (declared === undefined || columnTypeKey(declared) === columnTypeKey(column)) continue;
    throw contractError(
      'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
      `Model "${variant.modelName}" ${shared}, and its field "${fieldName}" gives column "${column.columnName}" type ${columnType(column)}, where the table declares ${columnType(declared)}. Give the field a column of its own.`,
      {
        meta: {
          modelName: variant.modelName,
          baseModelName: baseModel,
          namespaceId,
          tableName,
          fieldName,
        },
      },
    );
  }
}

type ModelField = ModelNode['fields'][number];

function restatementDiffers(own: ModelField, inherited: ModelField): boolean {
  const shape = (field: ModelField) =>
    canonicalStringify({
      columnName: field.columnName,
      codecId: field.descriptor.codecId,
      typeParams:
        field.descriptor.typeParams !== undefined &&
        Object.keys(field.descriptor.typeParams).length > 0
          ? field.descriptor.typeParams
          : undefined,
      nullable: field.nullable,
      many: field.many === true,
      elementNullable: field.elementNullable === true,
      default: field.default,
      executionDefaults: field.executionDefaults,
      valueObject: 'valueObjectName' in field ? field.valueObjectName : undefined,
      enum: 'enumTypeHandle' in field ? field.enumTypeHandle?.enumName : undefined,
    });
  return shape(own) !== shape(inherited);
}

/**
 * The models of a definition, each variant with a table of its own without the fields it restates exactly as its base declares them, which it inherits. As in the table merge, a base column a single-table variant maps is that variant's, not a base field. Refuses such a variant whose base has no primary key, since its rows are joined to the base's rows by that key, and a field that restates a base field differently. The base's key fields the variant's table carries to join on stay.
 */
export function modelsWithoutRestatedBaseFields(
  definition: ContractDefinition,
): readonly ModelNode[] {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  return definition.models.map((model) => {
    if (model.base === undefined || model.sharesBaseTable === true) return model;
    const { base: baseRef } = model;
    const base = definition.models.find(
      (candidate) =>
        candidate.modelName === baseRef.model &&
        modelNamespaceId(candidate, defaultNamespaceId) === baseRef.namespace,
    );
    if (base === undefined) return model;
    const namespaceId = modelNamespaceId(model, defaultNamespaceId);
    const baseKey = base.id?.columns ?? [];
    if (baseKey.length === 0) {
      throw contractError(
        'CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY',
        `Model "${model.modelName}" has table "${model.tableName}" of its own, joined to its base model "${base.modelName}" by the primary key of "${base.modelName}", but "${base.modelName}" has none. Give "${base.modelName}" a primary key, or store "${model.modelName}" in the table of "${base.modelName}".`,
        { meta: { modelName: model.modelName, baseModelName: base.modelName, namespaceId } },
      );
    }
    const linkColumns = model.id?.columns ?? [];
    const variantColumns = new Set(
      definition.models
        .filter(
          (candidate) =>
            candidate.sharesBaseTable === true &&
            ((candidate.base?.model === base.modelName &&
              candidate.base.namespace === baseRef.namespace) ||
              (candidate.tableName === base.tableName &&
                modelNamespaceId(candidate, defaultNamespaceId) === baseRef.namespace)),
        )
        .flatMap((candidate) => candidate.fields.map((field) => field.columnName)),
    );
    const baseFields = base.fields.filter((field) => !variantColumns.has(field.columnName));
    const fields = model.fields.filter((field) => {
      const inherited = baseFields.find((candidate) => candidate.fieldName === field.fieldName);
      if (inherited === undefined) return true;
      const joinsOnBaseKey =
        field.columnName === inherited.columnName &&
        baseKey.includes(field.columnName) &&
        linkColumns.includes(field.columnName);
      if (joinsOnBaseKey) return true;
      if (restatementDiffers(field, inherited)) {
        throw contractError(
          'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
          `Model "${model.modelName}" restates field "${field.fieldName}" of its base model "${base.modelName}" differently. A variant's rows hold its base's fields, so restate it exactly or remove it from the variant.`,
          {
            meta: {
              modelName: model.modelName,
              baseModelName: base.modelName,
              namespaceId,
              tableName: model.tableName,
              fieldName: field.fieldName,
            },
          },
        );
      }
      return false;
    });
    if (fields.length === model.fields.length) return model;
    const kept = new Set(fields.map((field) => field.columnName));
    const dropped = model.fields.filter((field) => !kept.has(field.columnName));
    const uses: readonly (readonly [string, readonly string[]])[] = [
      ['primary key', linkColumns.filter((column) => !baseKey.includes(column))],
      ...(model.uniques ?? []).map((unique) => ['unique constraint', unique.columns] as const),
      ...(model.indexes ?? []).map(
        (index) => ['index', (index.columns ?? []).map(indexColumnName)] as const,
      ),
      ...(model.foreignKeys ?? []).map(
        (foreignKey) => ['foreign key', foreignKey.columns] as const,
      ),
    ];
    for (const [what, columns] of uses) {
      const used = dropped.find((field) => columns.includes(field.columnName));
      if (used === undefined) continue;
      throw contractError(
        'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
        `Model "${model.modelName}" restates field "${used.fieldName}" of its base model "${base.modelName}", so it inherits the field, but its ${what} uses it, and its table "${model.tableName}" has no column for an inherited field. Declare the ${what} on the base model, or use a field of the variant's own.`,
        {
          meta: {
            modelName: model.modelName,
            baseModelName: base.modelName,
            namespaceId,
            tableName: model.tableName,
            fieldName: used.fieldName,
          },
        },
      );
    }
    return { ...model, fields };
  });
}
