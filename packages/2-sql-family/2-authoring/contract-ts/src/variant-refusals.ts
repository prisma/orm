import {
  describeSqlFieldType,
  type SqlFieldType,
  sameSqlFieldType,
} from '@internal/sql-contract/validators';
import { indexColumnName } from '@internal/sql-schema-ir/naming';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { ifDefined } from '@internal/utils/defined';
import type {
  ContractDefinition,
  ForeignKeyNode,
  ModelNode,
  RelationNode,
} from './contract-definition';
import { contractError } from './contract-errors';
import { modelLookupsOf, modelNamespaceId } from './model-references';
import { namespaceIdOrDefault } from './namespace-id';
import { sameForeignKeyNode } from './shared-table-constraints';
import type { ColumnDescription, ModelStorage, TableDescription } from './storage-description';

type VariantStorage = Extract<ModelStorage, { kind: 'baseTable' }>;

function columnType(column: ColumnDescription): SqlFieldType {
  if (column.valueObject !== undefined) {
    return {
      kind: 'valueObject',
      valueObjectName: column.valueObject.reference.entityName,
      many: column.valueObject.many !== false,
    };
  }
  return {
    kind: 'scalar',
    codecId: column.descriptor.codecId,
    typeParams: column.descriptor.typeParams,
    many: column.many !== false,
    enumName: column.enumTypeHandle?.enumName,
  };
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
      if (sameSqlFieldType(columnType(earlier.column), columnType(column))) continue;
      throw contractError(
        'CONTRACT.VARIANT_COLUMN_TYPE_CONFLICT',
        `Models "${earlier.model}" and "${variant.modelName}" share table "${tableName}" (single-table inheritance) and give its column "${column.columnName}" different types: ${describeSqlFieldType(columnType(earlier.column))} and ${describeSqlFieldType(columnType(column))}. A column has one type; give one of the fields a column of its own.`,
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
    if (declared === undefined || sameSqlFieldType(columnType(declared), columnType(column)))
      continue;
    throw contractError(
      'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
      `Model "${variant.modelName}" ${shared}, and its field "${fieldName}" gives column "${column.columnName}" type ${describeSqlFieldType(columnType(column))}, where the table declares ${describeSqlFieldType(columnType(declared))}. Give the field a column of its own.`,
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

/** The type a model field gives its column, as {@link sameSqlFieldType} compares it. */
export function modelFieldType(field: ModelField): SqlFieldType {
  if ('valueObjectName' in field) {
    return {
      kind: 'valueObject',
      valueObjectName: field.valueObjectName,
      many: field.many === true,
    };
  }
  return {
    kind: 'scalar',
    codecId: field.descriptor.codecId,
    typeParams: field.descriptor.typeParams,
    many: field.many === true,
    enumName: field.enumTypeHandle?.enumName,
  };
}

/** The type a field's column stores, by its codec, type parameters and list shape: a value object field's column holds the target's storage type for value objects, which a join key column copies. */
function storedType(field: ModelField): SqlFieldType {
  return {
    kind: 'scalar',
    codecId: field.descriptor.codecId,
    typeParams: field.descriptor.typeParams,
    many: field.many === true && !('valueObjectName' in field),
    enumName: undefined,
  };
}

/** Whether two model fields' columns store the same type: the same codec, type parameters and native list shape. */
function sameStoredType(a: ModelField, b: ModelField): boolean {
  return sameSqlFieldType(storedType(a), storedType(b));
}

function restatementDiffers(own: ModelField, inherited: ModelField): boolean {
  const rest = (field: ModelField) =>
    canonicalStringify({
      columnName: field.columnName,
      nullable: field.nullable,
      elementNullable: field.elementNullable === true,
      default: field.default ?? null,
      executionDefaults: field.executionDefaults ?? null,
    });
  return (
    !sameSqlFieldType(modelFieldType(own), modelFieldType(inherited)) ||
    rest(own) !== rest(inherited)
  );
}

/**
 * Refuses a foreign key of a single-table variant over a column it inherits: a column no field of the variant maps but a field of its base does, where the base declares the same foreign key. The table keeps that foreign key once, from the base, and the variant's relation has no field of its own to join on. A foreign key that differs from the base's is left to the table merge, which refuses it as a conflict.
 */
function assertNoRelationOverInheritedField(
  variant: ModelNode,
  definition: ContractDefinition,
): void {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const namespaceId = modelNamespaceId(variant, defaultNamespaceId);
  const base = definition.models.find((candidate) =>
    variant.base === undefined
      ? candidate.sharesBaseTable !== true &&
        candidate.tableName === variant.tableName &&
        modelNamespaceId(candidate, defaultNamespaceId) === namespaceId
      : candidate.modelName === variant.base.model &&
        modelNamespaceId(candidate, defaultNamespaceId) === variant.base.namespace,
  );
  if (base === undefined) return;
  const ownColumns = new Set(variant.fields.map((field) => field.columnName));
  for (const foreignKey of variant.foreignKeys ?? []) {
    const inherited = base.fields.find(
      (field) => foreignKey.columns.includes(field.columnName) && !ownColumns.has(field.columnName),
    );
    if (
      inherited === undefined ||
      !(base.foreignKeys ?? []).some((baseKey) => sameForeignKeyNode(baseKey, foreignKey))
    )
      continue;
    throw contractError(
      'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
      `Model "${variant.modelName}" shares table "${variant.tableName}" with its base model "${base.modelName}" (single-table inheritance) and inherits its field "${inherited.fieldName}", but its foreign key uses it, and "${base.modelName}" already declares that foreign key. Declare the relation on the base model, or use a field of the variant's own.`,
      {
        meta: {
          modelName: variant.modelName,
          baseModelName: base.modelName,
          namespaceId,
          tableName: variant.tableName,
          fieldName: inherited.fieldName,
        },
      },
    );
  }
}

/** The fields a base model keeps: as in the table merge, a base column a single-table variant maps is that variant's, not a base field. */
function fieldsKeptByBase(base: ModelNode, definition: ContractDefinition): readonly ModelField[] {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const baseNamespaceId = modelNamespaceId(base, defaultNamespaceId);
  const variantColumns = new Set(
    definition.models
      .filter(
        (candidate) =>
          candidate.sharesBaseTable === true &&
          ((candidate.base?.model === base.modelName &&
            candidate.base.namespace === baseNamespaceId) ||
            (candidate.tableName === base.tableName &&
              modelNamespaceId(candidate, defaultNamespaceId) === baseNamespaceId)),
      )
      .flatMap((candidate) => candidate.fields.map((field) => field.columnName)),
  );
  return base.fields.filter((field) => !variantColumns.has(field.columnName));
}

/**
 * Refuses a variant field or relation with the name of a base field or relation, which the variant inherits. A field of a variant with a table of its own may have the name of a base field: it restates that field.
 */
function assertNoNameOfBase(
  variant: ModelNode,
  base: ModelNode,
  baseFields: readonly ModelField[],
  namespaceId: string,
): void {
  const fieldNames = new Set(baseFields.map((field) => field.fieldName));
  const relationNames = new Set((base.relations ?? []).map((relation) => relation.fieldName));
  const restatable = variant.sharesBaseTable !== true;
  const fieldName =
    variant.fields.find(
      (field) =>
        relationNames.has(field.fieldName) || (!restatable && fieldNames.has(field.fieldName)),
    )?.fieldName ??
    (variant.relations ?? []).find(
      (relation) => relationNames.has(relation.fieldName) || fieldNames.has(relation.fieldName),
    )?.fieldName;
  if (fieldName === undefined) return;
  throw contractError(
    'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
    `Model "${variant.modelName}" declares "${fieldName}", which is the name of a field or relation of its base model "${base.modelName}". A variant inherits its base's fields and relations; remove "${fieldName}" from "${variant.modelName}", or give it another name.`,
    {
      meta: {
        modelName: variant.modelName,
        baseModelName: base.modelName,
        namespaceId,
        tableName: variant.tableName,
        fieldName,
      },
    },
  );
}

/** A variant's field for the base key its table joins on, with what it leaves out taken from the base's field: the enum or value object, element optionality, default and generated value. The join column the PSL source adds states none of them, and holds the base's value. */
function withOmissionsOfBaseKey(own: ModelField, inherited: ModelField): ModelField {
  const statesDomainType = 'valueObjectName' in own || own.enumTypeHandle !== undefined;
  const typed = statesDomainType
    ? own
    : { ...inherited, columnName: own.columnName, nullable: own.nullable };
  return {
    ...typed,
    ...ifDefined('elementNullable', own.elementNullable ?? inherited.elementNullable),
    ...ifDefined('default', own.default ?? inherited.default),
    ...ifDefined('executionDefaults', own.executionDefaults ?? inherited.executionDefaults),
  };
}

/**
 * Refuses a foreign key or relation of another model or table that references a field a variant inherits, which the client cannot follow: it has to reference the base's field. A relation is refused from either side, since the variant's side of it has no field to join on.
 */
function assertNotReferenced(
  variant: ModelNode,
  base: ModelNode,
  inherited: readonly ModelField[],
  definition: ContractDefinition,
): void {
  if (inherited.length === 0) return;
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const namespaceId = modelNamespaceId(variant, defaultNamespaceId);
  const { modelsByName, modelsByCoordinate } = modelLookupsOf(definition);
  const isVariant = (modelName: string, modelNamespace: string | undefined) =>
    (modelNamespace === undefined || modelNamespace === ''
      ? modelsByName.get(modelName)
      : modelsByCoordinate.get(`${modelNamespace}:${modelName}`)) === variant;
  const isVariantOwnTable = (tableName: string, tableNamespace: string | undefined) =>
    variant.sharesBaseTable !== true &&
    tableName === variant.tableName &&
    namespaceIdOrDefault(tableNamespace, defaultNamespaceId) === namespaceId;
  const inheritedIn = (columns: readonly string[]) =>
    inherited.find((field) => columns.includes(field.columnName));
  const foreignKeyTarget = ({ references }: ForeignKeyNode) =>
    references.spaceId === undefined &&
    (references.model === undefined
      ? isVariantOwnTable(references.table, references.namespaceId)
      : isVariant(references.model, references.namespaceId))
      ? inheritedIn(references.columns)
      : undefined;
  const relationTarget = (relation: RelationNode) =>
    relation.spaceId === undefined && isVariant(relation.toModel, relation.toNamespaceId)
      ? inheritedIn(
          relation.through === undefined ? relation.on.childColumns : (variant.id?.columns ?? []),
        )
      : undefined;
  const refuse = (owner: string, used: ModelField | undefined) => {
    if (used === undefined) return;
    throw contractError(
      'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
      `${owner} references field "${used.fieldName}" of model "${variant.modelName}", which "${variant.modelName}" restates and so inherits from its base model "${base.modelName}". A reference to a field a variant inherits is not supported yet; reference "${used.fieldName}" of "${base.modelName}" instead.`,
      {
        meta: {
          modelName: variant.modelName,
          baseModelName: base.modelName,
          namespaceId,
          tableName: variant.tableName,
          fieldName: used.fieldName,
        },
      },
    );
  };
  for (const model of definition.models) {
    const owner = `Model "${model.modelName}"`;
    const isVariantOfThis =
      model.base?.model === variant.modelName && model.base.namespace === namespaceId;
    for (const foreignKey of isVariantOfThis ? [] : (model.foreignKeys ?? [])) {
      refuse(owner, foreignKeyTarget(foreignKey));
    }
    for (const relation of model.relations ?? []) {
      refuse(owner, relationTarget(relation));
    }
  }
  for (const table of definition.tables ?? []) {
    for (const foreignKey of table.foreignKeys ?? []) {
      refuse(`Table "${table.tableName}"`, foreignKeyTarget(foreignKey));
    }
  }
}

/** A model of a definition as the build describes it, with the fields of a variant's table that hold the base's key to join on, which the variant's domain leaves out: its domain lists only its own fields. */
export interface ModelToDescribe {
  readonly model: ModelNode;
  readonly joinKeyFields: readonly string[];
}

/**
 * The models of a definition, each variant with a table of its own without the fields it restates exactly as its base declares them, which it inherits, and with the fields that hold the base's key in its table, which its domain leaves out. Refuses a variant field or relation that takes the name of a base field or relation it inherits. Refuses also such a variant whose base has no primary key, since its rows are joined to the base's rows by that key, a field that restates a base field differently, and a field of another name in the column of the base's key. A constraint, index or foreign key of the variant over a field it inherits is refused too, since its table has no column for it, and so is a reference to a field it inherits.
 */
export function modelsWithoutRestatedBaseFields(
  definition: ContractDefinition,
): readonly ModelToDescribe[] {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  return definition.models.map((model): ModelToDescribe => {
    if (model.sharesBaseTable === true) assertNoRelationOverInheritedField(model, definition);
    if (model.base === undefined) return { model, joinKeyFields: [] };
    const { base: baseRef } = model;
    const base = definition.models.find(
      (candidate) =>
        candidate.modelName === baseRef.model &&
        modelNamespaceId(candidate, defaultNamespaceId) === baseRef.namespace,
    );
    if (base === undefined) return { model, joinKeyFields: [] };
    const namespaceId = modelNamespaceId(model, defaultNamespaceId);
    const baseFields = fieldsKeptByBase(base, definition);
    assertNoNameOfBase(model, base, baseFields, namespaceId);
    const baseKey = base.id?.columns ?? [];
    if (model.sharesBaseTable === true) {
      const restatedKey = model.fields.filter((field) => baseKey.includes(field.columnName));
      assertNotReferenced(model, base, restatedKey, definition);
      return { model, joinKeyFields: [] };
    }
    if (baseKey.length === 0) {
      throw contractError(
        'CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY',
        `Model "${model.modelName}" has table "${model.tableName}" of its own, joined to its base model "${base.modelName}" by the primary key of "${base.modelName}", but "${base.modelName}" has none. Give "${base.modelName}" a primary key, or store "${model.modelName}" in the table of "${base.modelName}".`,
        { meta: { modelName: model.modelName, baseModelName: base.modelName, namespaceId } },
      );
    }
    const linkColumns = model.id?.columns ?? [];
    const joinKeyFields: string[] = [];
    const fields = model.fields.filter((field) => {
      const meta = {
        modelName: model.modelName,
        baseModelName: base.modelName,
        namespaceId,
        tableName: model.tableName,
        fieldName: field.fieldName,
      };
      const joinsOnBaseKey = baseKey.includes(field.columnName);
      const keyField = joinsOnBaseKey
        ? base.fields.find((candidate) => candidate.columnName === field.columnName)
        : undefined;
      if (joinsOnBaseKey && keyField?.fieldName !== field.fieldName) {
        throw contractError(
          'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
          `Model "${model.modelName}" stores its field "${field.fieldName}" in column "${field.columnName}" of its table "${model.tableName}", which holds the key of its base model "${base.modelName}" that the table joins on. The variant inherits that key, so remove "${field.fieldName}" from "${model.modelName}", or give it a column of its own.`,
          { meta },
        );
      }
      if (keyField !== undefined && !sameStoredType(field, keyField)) {
        throw contractError(
          'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
          `Model "${model.modelName}" joins its table "${model.tableName}" to its base model "${base.modelName}" on column "${field.columnName}", but its field "${field.fieldName}" stores it as ${describeSqlFieldType(storedType(field))}, where the base stores it as ${describeSqlFieldType(storedType(keyField))}. Give the join key the type of the base's key.`,
          { meta },
        );
      }
      const inherited =
        keyField ?? baseFields.find((candidate) => candidate.fieldName === field.fieldName);
      if (inherited === undefined) return true;
      const restated = keyField === undefined ? field : withOmissionsOfBaseKey(field, keyField);
      if (restatementDiffers(restated, inherited)) {
        throw contractError(
          'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
          `Model "${model.modelName}" restates field "${field.fieldName}" of its base model "${base.modelName}" differently. A variant's rows hold its base's fields, so restate it exactly or remove it from the variant.`,
          { meta },
        );
      }
      if (keyField === undefined) return false;
      joinKeyFields.push(field.fieldName);
      return true;
    });
    const restated = model.fields.filter(
      (field) => !fields.includes(field) || joinKeyFields.includes(field.fieldName),
    );
    for (const relation of model.relations ?? []) {
      const used = restated.find((field) => relation.on.parentColumns.includes(field.columnName));
      if (used === undefined) continue;
      throw contractError(
        'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        `Model "${model.modelName}" restates field "${used.fieldName}" of its base model "${base.modelName}", so it inherits the field, but its relation "${relation.fieldName}" uses it. A relation of a variant cannot use a field it inherits yet; declare the relation on the base model, or use a field of the variant's own.`,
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
    assertNotReferenced(model, base, restated, definition);
    if (fields.length === model.fields.length) return { model, joinKeyFields };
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
        'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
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
    return { model: { ...model, fields }, joinKeyFields };
  });
}
