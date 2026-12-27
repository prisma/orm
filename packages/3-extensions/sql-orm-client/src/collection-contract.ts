import type {
  Contract,
  ContractField,
  ContractFieldType,
  ContractRelationThrough,
  CrossReference,
} from '@internal/contract/types';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import { indexColumnName } from '@internal/sql-contract/index-naming';
import type { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { isExpression } from '@internal/sql-relational-core/expression';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { isStructuredError, type StructuredError } from '@internal/utils/structured-error';
import { cachedFor } from './contract-cache';
import { ormError } from './orm-errors';
import {
  domainModelTableInNamespace,
  resolveTableForContract,
  storageTableForContract,
} from './storage-resolution';
import type {
  IncludeThroughDescriptor,
  NestedCreateConflictAction,
  RelationCardinalityTag,
} from './types';
import { assertFilter } from './undefined-values';

type ModelStorageFields = Record<string, { column?: string }>;
type ModelEntry = {
  storage?: { table?: string; fields?: ModelStorageFields };
  relations?: Record<string, unknown>;
  fields?: Record<
    string,
    { type?: ContractFieldType; many?: ContractField['many']; nullable?: boolean }
  >;
  discriminator?: { field: string };
  variants?: Record<string, CrossReference>;
  base?: CrossReference;
};
type ModelsMap = Record<string, ModelEntry>;

export interface PolymorphismVariantInfo {
  readonly modelName: string;
  readonly namespaceId: string;
  readonly value: string;
  readonly table: string;
  readonly strategy: 'sti' | 'mti';
}

export interface PolymorphismInfo {
  readonly discriminatorField: string;
  readonly discriminatorColumn: string;
  readonly baseTable: string;
  readonly variants: ReadonlyMap<string, PolymorphismVariantInfo>;
  readonly mtiVariants: readonly PolymorphismVariantInfo[];
}

export const POLYMORPHIC_DISCRIMINATOR_ALIAS = '__prisma_polymorphic_discriminator';

// Model map for a model's metadata resolution. The lookup is always scoped to
// an explicit namespace coordinate (`orm.<ns>.<Model>`); bare-name access
// resolves the sole namespace upstream (in the ORM factory) before reaching
// here.
function modelsOf(contract: Contract<SqlStorage>, namespaceId: string): ModelsMap {
  const namespace = contract.domain.namespaces[namespaceId];
  if (namespace === undefined) {
    throw new InvariantError(`domain namespace "${namespaceId}" is not present on the contract`);
  }
  return blindCast<ModelsMap, 'domain namespace models are model entries for this SQL contract'>(
    namespace.models,
  );
}

function metadataCacheKey(namespaceId: string, modelName: string): string {
  return JSON.stringify([namespaceId, modelName]);
}

export function modelOf(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  name: string,
): ModelEntry | undefined {
  const model = contract.domain.namespaces[namespaceId]?.models[name];
  return model === undefined
    ? undefined
    : blindCast<ModelEntry, 'domain namespace model is a model entry for this SQL contract'>(model);
}

const polymorphismCache = new WeakMap<object, Map<string, PolymorphismInfo | undefined>>();

export function resolvePolymorphismInfo(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): PolymorphismInfo | undefined {
  let perContract = polymorphismCache.get(contract);
  if (!perContract) {
    perContract = new Map();
    polymorphismCache.set(contract, perContract);
  }
  const cacheKey = metadataCacheKey(namespaceId, modelName);
  if (perContract.has(cacheKey)) return perContract.get(cacheKey);

  const models = modelsOf(contract, namespaceId);
  const model = models[modelName];
  if (!model?.discriminator || !model.variants) {
    perContract.set(cacheKey, undefined);
    return undefined;
  }

  const baseTable = model.storage?.table;
  if (!baseTable) {
    perContract.set(cacheKey, undefined);
    return undefined;
  }

  const discriminatorField = model.discriminator.field;
  const discriminatorColumn = columnOfContractField(
    contract,
    namespaceId,
    modelName,
    discriminatorField,
  );

  const variants = new Map<string, PolymorphismVariantInfo>();
  const mtiVariants: PolymorphismVariantInfo[] = [];

  for (const [value, variantRef] of Object.entries(model.variants)) {
    const variantModelName = variantRef.model;
    const variantModel = modelOf(contract, variantRef.namespace, variantModelName);
    if (!variantModel) {
      throw new InvariantError(
        `Model "${modelName}" declares variant "${variantModelName}", but that model is missing from the contract`,
      );
    }
    const variantTable = variantModel.storage?.table ?? baseTable;
    const strategy =
      variantRef.namespace === namespaceId && variantTable === baseTable ? 'sti' : 'mti';

    const info: PolymorphismVariantInfo = {
      modelName: variantModelName,
      namespaceId: variantRef.namespace,
      value,
      table: variantTable,
      strategy,
    };

    variants.set(value, info);
    if (strategy === 'mti') {
      mtiVariants.push(info);
    }
  }

  const result: PolymorphismInfo = {
    discriminatorField,
    discriminatorColumn,
    baseTable,
    variants,
    mtiVariants,
  };

  perContract.set(cacheKey, result);
  return result;
}

/** The collection a model name stands for: the model's own, or, for a variant, its base model's narrowed to the variant's discriminator value. */
export interface CollectionTarget {
  readonly namespaceId: string;
  readonly modelName: string;
  readonly variantValue: string | undefined;
}

/**
 * Resolves the collection a model name stands for. Everything that builds a collection from a model name, or follows a relation to one, resolves it here, so that a variant model is always its base narrowed to the variant (ADR 353).
 */
export function collectionTargetOf(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): CollectionTarget {
  const base = modelOf(contract, namespaceId, modelName)?.base;
  if (base === undefined) return { namespaceId, modelName, variantValue: undefined };
  const variants = resolvePolymorphismInfo(contract, base.namespace, base.model)?.variants;
  const variant = [...(variants?.values() ?? [])].find(
    (candidate) => candidate.modelName === modelName && candidate.namespaceId === namespaceId,
  );
  if (variant === undefined) {
    throw new InvariantError(
      `Model "${modelName}" names base "${base.model}", which does not list it as a variant`,
    );
  }
  return { namespaceId: base.namespace, modelName: base.model, variantValue: variant.value };
}

/** The table and column a field maps. */
export interface FieldColumn {
  readonly namespaceId: string;
  readonly table: string;
  readonly column: string;
}

/*
 * The field-to-column maps. Each name says which fields it holds:
 * - `Own`: the model's own fields only.
 * - `Model`: the model's own fields and the fields it inherits from its base models.
 * - `ModelAndVariant`: those, plus the fields of one narrowed variant.
 * - `ModelAndEveryVariant`: those, plus the fields of every variant.
 * The column-to-field maps use the same names.
 */

/** The column each of the model's own fields maps, keyed by field name. */
export function getOwnFieldColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Readonly<Record<string, string>> {
  return cachedFor(contract, ['ownFieldColumns', namespaceId, modelName], () => {
    const storageFields = modelsOf(contract, namespaceId)[modelName]?.storage?.fields ?? {};
    const columns: Record<string, string> = {};
    for (const [field, storage] of Object.entries(storageFields)) {
      if (storage?.column) columns[field] = storage.column;
    }
    return columns;
  });
}

/**
 * A model's fields, keyed by field name, with the table and column each maps: its own fields on its own table, and the fields it inherits from its base model on the base model's table. This is the one list of a model's fields; a column no field maps has no entry.
 */
export function getModelFields(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Readonly<Record<string, FieldColumn>> {
  return cachedFor(contract, ['modelFields', namespaceId, modelName], () => {
    const model = modelOf(contract, namespaceId, modelName);
    const table = model?.storage?.table;
    const own =
      table === undefined
        ? {}
        : Object.fromEntries(
            Object.entries(getOwnFieldColumns(contract, namespaceId, modelName)).map(
              ([field, column]) => [field, { namespaceId, table, column }],
            ),
          );
    const base = model?.base;
    return {
      ...(base === undefined ? {} : getModelFields(contract, base.namespace, base.model)),
      ...own,
    };
  });
}

/** The column each of a model's own and inherited fields maps, keyed by field name. */
export function getModelFieldColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Readonly<Record<string, string>> {
  return cachedFor(contract, ['modelFieldColumns', namespaceId, modelName], () =>
    Object.fromEntries(
      Object.entries(getModelFields(contract, namespaceId, modelName)).map(
        ([field, { column }]) => [field, column],
      ),
    ),
  );
}

/**
 * The column each field of the model and of the variant `variantValue` maps, keyed by field name. Without a variant, the model's fields alone.
 *
 * Which surface accepts which field, and on which table, is `callerColumn`'s rule (`collection-column-mapping.ts`): after `variant()`, every surface that takes a field accepts the narrowed variant's fields, each on the table that holds it. A collection that is not narrowed reads the base table only, so only `select`, whose polymorphic projection joins each variant's table, accepts variant fields there (`getModelAndEveryVariantFieldColumns`).
 */
export function getModelAndVariantFieldColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  variantValue: string | undefined,
): Readonly<Record<string, string>> {
  return cachedFor(
    contract,
    ['modelAndVariantFieldColumns', namespaceId, modelName, variantValue ?? null],
    () => ({
      ...(variantValue === undefined
        ? {}
        : getOwnFieldColumns(
            contract,
            ...addressedModel(contract, namespaceId, modelName, variantValue),
          )),
      ...getModelFieldColumns(contract, namespaceId, modelName),
    }),
  );
}

/**
 * Every column each field of the model and of every one of its variants maps, keyed by field name. Two variants may map one field name to different columns, so a name can map several columns.
 */
export function getModelAndEveryVariantFieldColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Readonly<Record<string, readonly string[]>> {
  return cachedFor(contract, ['modelAndEveryVariantFieldColumns', namespaceId, modelName], () => {
    const columns: Record<string, string[]> = {};
    const add = (fieldColumns: Readonly<Record<string, string>>) => {
      for (const [field, column] of Object.entries(fieldColumns)) {
        const existing = Object.hasOwn(columns, field) ? (columns[field] ?? []) : [];
        if (!existing.includes(column)) existing.push(column);
        columns[field] = existing;
      }
    };
    add(getModelFieldColumns(contract, namespaceId, modelName));
    const modelFields = new Set(Object.keys(columns));
    for (const variant of resolvePolymorphismInfo(
      contract,
      namespaceId,
      modelName,
    )?.variants.values() ?? []) {
      add(
        Object.fromEntries(
          Object.entries(
            getOwnFieldColumns(contract, variant.namespaceId, variant.modelName),
          ).filter(([field]) => !modelFields.has(field)),
        ),
      );
    }
    return columns;
  });
}

export interface RequiredField {
  readonly name: string;
  readonly column: string;
  /** Whether a row that leaves the field out still gets a value: from the column's default, or generated on create. */
  readonly hasDefault: boolean;
}

/** The domain declaration of a model's own or inherited field. */
export function domainFieldOf(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  name: string,
): { readonly many?: unknown; readonly nullable?: boolean } | undefined {
  let model = modelOf(contract, namespaceId, modelName);
  while (model !== undefined) {
    const fields = model.fields ?? {};
    if (Object.hasOwn(fields, name)) return fields[name];
    const base = model.base;
    model = base === undefined ? undefined : modelOf(contract, base.namespace, base.model);
  }
  return undefined;
}

/** The nullability a model declares for a field, or its column's when it declares none. The column of a required field of a variant that shares its base's table is nullable. */
export function isFieldNullable(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  name: string,
  column: { readonly nullable: boolean },
): boolean {
  return domainFieldOf(contract, namespaceId, modelName, name)?.nullable ?? column.nullable;
}

/** The model's own fields that the contract declares required. The declaration is the domain field's: the column of a variant that shares its base's table is nullable. */
export function getOwnRequiredFields(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): readonly RequiredField[] {
  return cachedFor(contract, ['ownRequiredFields', namespaceId, modelName], () => {
    const model = modelOf(contract, namespaceId, modelName);
    const table = model?.storage?.table;
    if (table === undefined) return [];
    const { columns } = storageTableForContract(contract, namespaceId, table);
    return Object.entries(getOwnFieldColumns(contract, namespaceId, modelName))
      .filter(([name]) => model?.fields?.[name]?.nullable === false)
      .map(([name, column]) => ({
        name,
        column,
        hasDefault:
          columns[column]?.default !== undefined ||
          hasExecutionCreateDefault(contract, namespaceId, table, column),
      }));
  });
}

/** The field each column of the model's own fields maps, keyed by column. */
export function getOwnColumnFields(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Readonly<Record<string, string>> {
  return cachedFor(contract, ['ownColumnFields', namespaceId, modelName], () =>
    invert(getOwnFieldColumns(contract, namespaceId, modelName)),
  );
}

/** The field each column of the model's own and inherited fields maps, keyed by column. */
export function getModelColumnFields(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Readonly<Record<string, string>> {
  return cachedFor(contract, ['modelColumnFields', namespaceId, modelName], () =>
    invert(getModelFieldColumns(contract, namespaceId, modelName)),
  );
}

function invert(map: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(map).map(([key, value]) => [value, key]));
}

/**
 * The column a name a caller passed maps in `fieldColumns`. A name that is not a field is refused with `ORM.FIELD_UNKNOWN`, so no caller reaches a column by its column name, including a column no field maps.
 */
export function columnOfCallerField(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  fieldColumns: Readonly<Record<string, string>>,
  modelName: string,
  fieldName: string,
): string {
  const column = Object.hasOwn(fieldColumns, fieldName) ? fieldColumns[fieldName] : undefined;
  if (column === undefined) {
    throw callerFieldUnknown(contract, namespaceId, fieldColumns, modelName, fieldName);
  }
  return column;
}

/**
 * The refusal of a name a caller passed that is not a field of the model it addressed. When the name is the column of one of the fields in `fieldColumns`, or a column that no field maps on a table of the model's hierarchy, the message says so and names the table.
 */
export function callerFieldUnknown(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  fieldColumns: Readonly<Record<string, string | readonly string[]>>,
  modelName: string,
  fieldName: string,
): StructuredError {
  const unknown = `Model "${modelName}" has no field "${fieldName}"`;
  const fieldForColumn = Object.entries(fieldColumns).find(([, columns]) =>
    typeof columns === 'string' ? columns === fieldName : columns.includes(fieldName),
  )?.[0];
  if (fieldForColumn !== undefined) {
    return ormError(
      'ORM.FIELD_UNKNOWN',
      `${unknown}. "${fieldName}" is the column of field "${fieldForColumn}"; pass the field name.`,
      { meta: { model: modelName, field: fieldName, fieldForColumn } },
    );
  }
  const unmapped = getUnmappedColumns(contract, namespaceId, modelName).find(
    ({ column }) => column === fieldName,
  );
  const hint =
    unmapped === undefined
      ? ''
      : `. Table "${unmapped.table}" has a column "${fieldName}" that no field maps, so the ORM cannot read or write it.`;
  return ormError('ORM.FIELD_UNKNOWN', `${unknown}${hint}`, {
    meta: { model: modelName, field: fieldName },
  });
}

/** The columns of the tables of a model's hierarchy that no field of the hierarchy maps. */
function getUnmappedColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): readonly { readonly table: string; readonly column: string }[] {
  return cachedFor(contract, ['unmappedColumns', namespaceId, modelName], () => {
    const root = hierarchyRoot(contract, namespaceId, modelName);
    const rootTable = domainModelTableInNamespace(contract, root.namespaceId, root.modelName);
    if (rootTable === undefined) return [];
    const polymorphism = resolvePolymorphismInfo(contract, root.namespaceId, root.modelName);
    const models = [{ ...root, table: rootTable }, ...(polymorphism?.mtiVariants ?? [])];
    return models.flatMap((model) => {
      const read = new Set(
        getColumnsReadOnTable(contract, model.namespaceId, model.modelName, model.table),
      );
      return getAllTableColumns(contract, model.namespaceId, model.table)
        .filter((column) => !read.has(column))
        .map((column) => ({ table: model.table, column }));
    });
  });
}

function hierarchyRoot(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): { readonly namespaceId: string; readonly modelName: string } {
  const base = modelOf(contract, namespaceId, modelName)?.base;
  return base === undefined
    ? { namespaceId, modelName }
    : hierarchyRoot(contract, base.namespace, base.model);
}

/**
 * The column a field name the contract itself gives maps among the model's own and inherited fields, such as a relation's join field or a discriminator. The contract was validated, so a name that is not a field is an internal error.
 */
export function columnOfContractField(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  fieldName: string,
): string {
  const fieldColumns = getModelFieldColumns(contract, namespaceId, modelName);
  const column = Object.hasOwn(fieldColumns, fieldName) ? fieldColumns[fieldName] : undefined;
  if (column === undefined) {
    throw new InvariantError(`Model "${modelName}" has no field "${fieldName}" the contract names`);
  }
  return column;
}

/**
 * The field that maps `column` in `columnFields`. The ORM only asks this for a column it chose itself, such as a key column or a column it projected, so a column no field maps is an internal error.
 */
export function fieldOfColumn(
  columnFields: Readonly<Record<string, string>>,
  modelName: string,
  column: string,
): string {
  const field = Object.hasOwn(columnFields, column) ? columnFields[column] : undefined;
  if (field === undefined) {
    throw new InvariantError(`Column "${column}" of model "${modelName}" is mapped by no field`);
  }
  return field;
}

/** Where a relation's join columns are on its target. */
export interface RelationTargetColumns {
  readonly columns: readonly string[];
  /** The variant whose own table holds the columns, or `undefined` when the target's root table does. */
  readonly ownTableOf: string | undefined;
}

/**
 * The columns of a relation's target its rows are joined on. A relation to a variant with its own table can name the variant's own field, whose column is on that table, or a key the variant inherits, which is on the root table.
 */
export function resolveRelationTargetColumns(
  contract: Contract<SqlStorage>,
  relation: RelationTargetReference,
): RelationTargetColumns {
  const { to, toNamespace, toVariantValue, through } = relation;
  const ownFields =
    toVariantValue === undefined
      ? {}
      : resolveVariantFieldColumns(contract, toNamespace, to, toVariantValue);
  if (through !== undefined) {
    const ownColumns = Object.values(ownFields).map(({ column }) => column);
    const inOwnTable =
      ownColumns.length > 0 && through.targetColumns.every((column) => ownColumns.includes(column));
    return {
      columns: through.targetColumns,
      ownTableOf: inOwnTable ? toVariantValue : undefined,
    };
  }
  const { targetFields } = relation.on;
  const own = targetFields.filter((field) => Object.hasOwn(ownFields, field));
  if (own.length > 0 && own.length < targetFields.length) {
    throw new InvariantError(
      `A relation to variant "${toVariantValue}" of model "${to}" joins on fields of both of the variant's tables: ${targetFields.join(', ')}`,
    );
  }
  const [namespaceId, modelName] = addressedModel(contract, toNamespace, to, toVariantValue);
  return {
    columns: targetFields.map((field) =>
      columnOfContractField(contract, namespaceId, modelName, field),
    ),
    ownTableOf: own.length > 0 ? toVariantValue : undefined,
  };
}

/**
 * The fields a multi-table variant declares, with the table and column each maps, which is the variant's own table the read path joins. A single-table variant's columns are on the base table, and inherited fields are on the base model's table, so neither appears here.
 */
export function resolveVariantFieldColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  baseModelName: string,
  variantValue: string,
): Readonly<Record<string, FieldColumn>> {
  const variant = resolvePolymorphismInfo(contract, namespaceId, baseModelName)?.variants.get(
    variantValue,
  );
  if (variant?.strategy !== 'mti') return {};
  return Object.fromEntries(
    Object.entries(getModelFields(contract, variant.namespaceId, variant.modelName)).filter(
      ([, field]) => field.namespaceId === variant.namespaceId && field.table === variant.table,
    ),
  );
}

function isTableAmbiguousError(error: unknown): boolean {
  return isStructuredError(error) && error.code === 'CONTRACT.TABLE_AMBIGUOUS';
}

/** Every column of a table, in table order. */
export function getAllTableColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): string[] {
  try {
    return Object.keys(storageTableForContract(contract, namespaceId, tableName).columns);
  } catch (error) {
    // Surface the ambiguous-bare-name fail-fast rather than masking it as an
    // unknown table.
    if (isTableAmbiguousError(error)) {
      throw error;
    }
    throw ormError('ORM.TABLE_UNKNOWN', `Unknown table "${tableName}" in SQL ORM query planner`, {
      meta: { namespaceId, tableName },
    });
  }
}

function isMultiTableVariantTable(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tableNamespaceId: string,
  tableName: string,
): boolean {
  const base = modelOf(contract, namespaceId, modelName)?.base;
  return (
    base !== undefined &&
    namespaceId === tableNamespaceId &&
    domainModelTableInNamespace(contract, namespaceId, modelName) === tableName &&
    (base.namespace !== tableNamespaceId ||
      domainModelTableInNamespace(contract, base.namespace, base.model) !== tableName)
  );
}

/**
 * The columns of `tableName` a query on `modelName` reads, in table order: the columns on that table of the model's own and inherited fields and of its variants' fields, and, on a multi-table variant's table, the key the variant inherits. Any other column of the table is storage the model does not map, and the ORM never reads it into a row.
 */
export function getColumnsReadOnTable(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tableName: string,
  tableNamespaceId: string = namespaceId,
): string[] {
  const cacheKey = ['columnsReadOnTable', namespaceId, modelName, tableNamespaceId, tableName];
  return cachedFor(contract, cacheKey, () => {
    const read = new Set<string>();
    const addFieldsOnTable = (modelNamespaceId: string, name: string) => {
      for (const field of Object.values(getModelFields(contract, modelNamespaceId, name))) {
        if (field.namespaceId === tableNamespaceId && field.table === tableName) {
          read.add(field.column);
        }
      }
    };
    const addInheritedKey = () => {
      for (const column of resolvePrimaryKeyColumns(contract, tableNamespaceId, tableName)) {
        read.add(column);
      }
    };
    addFieldsOnTable(namespaceId, modelName);
    if (isMultiTableVariantTable(contract, namespaceId, modelName, tableNamespaceId, tableName)) {
      addInheritedKey();
    }
    const variants = resolvePolymorphismInfo(contract, namespaceId, modelName)?.variants.values();
    for (const variant of variants ?? []) {
      if (variant.namespaceId !== tableNamespaceId || variant.table !== tableName) continue;
      addFieldsOnTable(variant.namespaceId, variant.modelName);
      if (variant.strategy === 'mti') addInheritedKey();
    }
    return getAllTableColumns(contract, tableNamespaceId, tableName).filter((column) =>
      read.has(column),
    );
  });
}

/** The namespace and name of the model a query or write addresses: the variant it is narrowed to, otherwise the collection's model. */
export function addressedModel(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  variantValue: string | undefined,
): readonly [namespaceId: string, modelName: string] {
  const variant =
    variantValue === undefined
      ? undefined
      : resolvePolymorphismInfo(contract, namespaceId, modelName)?.variants.get(variantValue);
  return variant === undefined
    ? [namespaceId, modelName]
    : [variant.namespaceId, variant.modelName];
}

/** The name of the model a query or write addresses, for messages: the variant's, on a collection narrowed to one. */
export function addressedName(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  variantValue: string | undefined,
): string {
  return addressedModel(contract, namespaceId, modelName, variantValue)[1];
}

export interface ResolvedThrough extends ContractRelationThrough {
  readonly requiredPayloadColumns: readonly string[];
}

export interface RelationTargetReference {
  /** The model of the target's collection: for a relation to a variant, its base model. */
  readonly to: string;
  readonly toNamespace: string;
  /** The variant the target's collection is narrowed to, by its discriminator value. */
  readonly toVariantValue?: string;
  readonly on: { readonly targetFields: readonly string[] };
  readonly through?: Pick<ContractRelationThrough, 'targetColumns'>;
}

export interface ResolvedRelation extends RelationTargetReference {
  readonly toSpace?: string;
  readonly cardinality: RelationCardinalityTag | undefined;
  readonly on: {
    readonly localFields: readonly string[];
    readonly targetFields: readonly string[];
  };
  readonly through?: ResolvedThrough;
}

/** The model a relation names in the contract, for messages: the variant, not its base. */
export function relationTargetName(
  contract: Contract<SqlStorage>,
  { to, toNamespace, toVariantValue }: RelationTargetReference,
): string {
  return addressedName(contract, toNamespace, to, toVariantValue);
}

export interface ResolvedIncludeRelation {
  readonly relatedModelName: string;
  readonly relatedNamespaceId: string;
  readonly relatedTableName: string;
  /** The variant the related collection is narrowed to, for a relation whose target is a variant. */
  readonly relatedVariantValue?: string;
  readonly localVariantValue?: string;
  /** The variant whose own table holds `targetColumns`; the related model's table does when absent. */
  readonly targetVariantValue?: string;
  /** Target-side join columns, positionally paired with `localColumns`. */
  readonly targetColumns: readonly string[];
  /** Local-side join columns, positionally paired with `targetColumns`. */
  readonly localColumns: readonly string[];
  readonly cardinality: RelationCardinalityTag | undefined;
  readonly through?: IncludeThroughDescriptor;
}

export function resolveIncludeRelation(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  baseModelName: string,
  relationName: string,
  variantValue?: string,
): ResolvedIncludeRelation {
  const polymorphism = resolvePolymorphismInfo(contract, namespaceId, baseModelName);
  const variant = variantValue === undefined ? undefined : polymorphism?.variants.get(variantValue);
  let declaringNamespaceId = namespaceId;
  let declaringModelName = baseModelName;
  let localVariantValue: string | undefined;
  let relation: ResolvedRelation | undefined;

  if (variant !== undefined) {
    const variantRelations = resolveModelRelations(
      contract,
      variant.namespaceId,
      variant.modelName,
    );
    const candidate = Object.hasOwn(variantRelations, relationName)
      ? variantRelations[relationName]
      : undefined;
    if (candidate !== undefined) {
      relation = candidate;
      declaringNamespaceId = variant.namespaceId;
      declaringModelName = variant.modelName;
      localVariantValue = variant.strategy === 'mti' ? variant.value : undefined;
    }
  }

  const baseRelations = resolveModelRelations(contract, namespaceId, baseModelName);
  relation ??= Object.hasOwn(baseRelations, relationName) ? baseRelations[relationName] : undefined;
  if (!relation) {
    const model = addressedName(contract, namespaceId, baseModelName, variantValue);
    throw ormError(
      'ORM.RELATION_UNKNOWN',
      `Relation '${relationName}' not found on model '${model}'`,
      { meta: { model, relation: relationName } },
    );
  }
  assertRelationInThisSpace(declaringModelName, relationName, relation);
  const { localFields, targetFields } = relation.on;
  if (localFields.length === 0 || localFields.length !== targetFields.length) {
    throw new InvariantError(
      `Relation '${relationName}' on model '${declaringModelName}' has incomplete join metadata: ${localFields.length} local field(s), ${targetFields.length} target field(s)`,
    );
  }
  const localColumns = localFields.map((field) =>
    columnOfContractField(contract, declaringNamespaceId, declaringModelName, field),
  );
  const target = resolveRelationTargetColumns(contract, relation);

  const relatedTableName = resolveModelTableName(contract, relation.toNamespace, relation.to);

  let through: IncludeThroughDescriptor | undefined;
  if (relation.through !== undefined) {
    through = {
      table: relation.through.table,
      namespaceId: relation.through.namespaceId,
      parentColumns: relation.through.parentColumns,
      childColumns: relation.through.childColumns,
      targetColumns: relation.through.targetColumns,
      parentLocalColumns: localColumns,
    };
  }

  return {
    relatedModelName: relation.to,
    relatedNamespaceId: relation.toNamespace,
    relatedTableName,
    ...ifDefined('relatedVariantValue', relation.toVariantValue),
    ...ifDefined('localVariantValue', localVariantValue),
    ...ifDefined('targetVariantValue', target.ownTableOf),
    targetColumns: relation.through === undefined ? target.columns : relation.on.targetFields,
    localColumns,
    cardinality: relation.cardinality,
    ...ifDefined('through', through),
  };
}

export function resolveThrough(
  contract: Contract<SqlStorage>,
  through: ContractRelationThrough | undefined,
): ResolvedThrough | undefined {
  if (!through) return undefined;
  const { table, namespaceId, parentColumns, childColumns, targetColumns } = through;

  const ns = contract.storage.namespaces[namespaceId];
  const junctionTable = ns?.entries.table?.[table];
  if (!junctionTable) return undefined;

  const fkColumnSet = new Set<string>([...parentColumns, ...childColumns]);
  const requiredPayloadColumns: string[] = [];
  for (const [colName, col] of Object.entries(junctionTable.columns)) {
    if (
      !fkColumnSet.has(colName) &&
      !col.nullable &&
      col.default === undefined &&
      !hasExecutionCreateDefault(contract, namespaceId, table, colName)
    ) {
      requiredPayloadColumns.push(colName);
    }
  }

  return {
    table,
    namespaceId,
    parentColumns,
    childColumns,
    targetColumns,
    requiredPayloadColumns,
  };
}

function hasExecutionCreateDefault(
  contract: Contract<SqlStorage>,
  namespace: string,
  table: string,
  column: string,
): boolean {
  return (
    contract.execution?.mutations.defaults.some(
      (mutationDefault) =>
        mutationDefault.ref.namespace === namespace &&
        mutationDefault.ref.entry === table &&
        mutationDefault.ref.field === column &&
        mutationDefault.onCreate !== undefined,
    ) ?? false
  );
}

function listedFields(fields: readonly string[]): string {
  const quoted = fields.map((field) => `"${field}"`);
  return quoted.length === 1 ? `the field ${quoted[0]}` : `the fields ${quoted.join(', ')}`;
}

export function assertRelationInThisSpace(
  modelName: string,
  relationName: string,
  relation: ResolvedRelation,
): void {
  if (relation.toSpace === undefined) return;
  throw ormError(
    'ORM.RELATION_OTHER_SPACE',
    `Relation "${relationName}" on model "${modelName}" points to a model in contract space "${relation.toSpace}", so a query cannot follow it.`,
    {
      why: 'Querying across contract spaces is not supported. A relation into another contract space exists so the database enforces its foreign key.',
      fix: `Remove "${relationName}" from the include, filter or nested write, and use ${listedFields(relation.on.localFields)} of ${modelName} directly, by value.`,
      meta: { model: modelName, relation: relationName, space: relation.toSpace },
    },
  );
}

const modelRelationsCache = new WeakMap<object, Map<string, Record<string, ResolvedRelation>>>();

export function resolveModelRelations(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Record<string, ResolvedRelation> {
  let perContract = modelRelationsCache.get(contract);
  if (!perContract) {
    perContract = new Map();
    modelRelationsCache.set(contract, perContract);
  }
  const cacheKey = metadataCacheKey(namespaceId, modelName);
  const cached = perContract.get(cacheKey);
  if (cached) return cached;

  const models = modelsOf(contract, namespaceId);
  const relationMap = models[modelName]?.relations ?? {};
  const resolved: Record<string, ResolvedRelation> = {};

  for (const [name, value] of Object.entries(relationMap)) {
    if (!value || typeof value !== 'object') continue;

    const rel = blindCast<
      {
        to?: CrossReference;
        cardinality?: unknown;
        on?: { localFields?: unknown; targetFields?: unknown };
        through?: ContractRelationThrough;
      },
      'relation metadata is object-shaped and validated before use'
    >(value);
    const localFields = rel.on?.localFields;
    const targetFields = rel.on?.targetFields;

    if (
      !rel.to ||
      typeof rel.to !== 'object' ||
      typeof rel.to.model !== 'string' ||
      !Array.isArray(localFields) ||
      !Array.isArray(targetFields)
    ) {
      continue;
    }

    const through = resolveThrough(contract, rel.through);
    const target =
      rel.to.space === undefined
        ? collectionTargetOf(contract, rel.to.namespace, rel.to.model)
        : { namespaceId: rel.to.namespace, modelName: rel.to.model, variantValue: undefined };

    resolved[name] = {
      to: target.modelName,
      toNamespace: target.namespaceId,
      ...ifDefined('toVariantValue', target.variantValue),
      ...ifDefined('toSpace', rel.to.space),
      cardinality: parseRelationCardinality(rel.cardinality),
      on: {
        localFields: blindCast<readonly string[], 'relation localFields array was validated above'>(
          localFields,
        ),
        targetFields: blindCast<
          readonly string[],
          'relation targetFields array was validated above'
        >(targetFields),
      },
      ...(through !== undefined ? { through } : {}),
    };
  }

  perContract.set(cacheKey, resolved);
  return resolved;
}

export function parseRelationCardinality(value: unknown): RelationCardinalityTag | undefined {
  if (value === '1:1' || value === 'N:1' || value === '1:N' || value === 'N:M') {
    return value;
  }
  return undefined;
}

export function resolveUpsertConflictColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  conflictOn: readonly string[] | undefined,
): string[] {
  if (conflictOn !== undefined) {
    return resolveInsertConflictColumns(
      contract,
      namespaceId,
      modelName,
      'upsert()',
      conflictOn,
      'update',
    );
  }
  const tableName = resolveModelTableName(contract, namespaceId, modelName);
  const primaryKeyColumns =
    storageTableForContract(contract, namespaceId, tableName).primaryKey?.columns ?? [];
  return [...primaryKeyColumns];
}

export function resolveModelTableName(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): string {
  const table = domainModelTableInNamespace(contract, namespaceId, modelName);
  if (table === undefined) {
    throw new InvariantError(
      `Model "${modelName}" has invalid or missing storage.table in namespace "${namespaceId}"`,
    );
  }
  return table;
}

export function resolvePrimaryKeyColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): readonly string[] {
  const columns =
    resolveTableForContract(contract, namespaceId, tableName)?.table.primaryKey?.columns ?? [];
  if (columns.length === 0) {
    throw new InvariantError(
      `Table "${tableName}" in namespace "${namespaceId}" has no primary key to join its multi-table variants on`,
    );
  }
  return columns;
}

export function resolveRowIdentityColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): readonly string[] {
  let table: StorageTable;
  try {
    table = storageTableForContract(contract, namespaceId, tableName);
  } catch (error) {
    // An ambiguous bare name is a real diagnostic the caller must see — never
    // mask it as "table has no identity columns" (which surfaces as a
    // misleading "no primary key" error). A genuinely unknown table stays
    // lenient and resolves to no identity columns.
    if (isTableAmbiguousError(error)) {
      throw error;
    }
    return [];
  }
  if (table.primaryKey && table.primaryKey.columns.length > 0) {
    return table.primaryKey.columns;
  }
  const identity = table.uniques.find(
    (unique) =>
      unique.columns.length > 0 &&
      unique.columns.every((column) => table.columns?.[column]?.nullable !== true),
  );
  return identity?.columns ?? [];
}

export function resolveUniqueKeyColumnSets(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): readonly (readonly string[])[] {
  return uniqueStructuresOf(contract, namespaceId, tableName).flatMap((structure) =>
    structure.kind === 'key' ? [structure.columns] : [],
  );
}

/**
 * A structure that makes rows of a table unique: the primary key or a unique constraint (`key`), or a unique index the contract declares (`index`), over columns or, for an expression index, over an expression.
 */
export type UniqueStructure =
  | { readonly kind: 'key'; readonly columns: readonly string[] }
  | {
      readonly kind: 'index';
      readonly columns: readonly string[];
      readonly where: string | undefined;
    }
  | { readonly kind: 'expression-index'; readonly expression: string };

/** Every unique structure of the table. The sets the ORM uses are subsets of it: `resolveUniqueKeyColumnSets` for criteria, `resolveConflictTargetColumnSets` for `conflictOn`, `resolveSkipConflictColumnSets` for a skip without a target. */
export function uniqueStructuresOf(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): readonly UniqueStructure[] {
  return cachedFor(contract, ['uniqueStructures', namespaceId, tableName], () => {
    const table = storageTableForContract(contract, namespaceId, tableName);
    const keys: UniqueStructure[] = [
      table.primaryKey?.columns ?? [],
      ...table.uniques.map((unique) => unique.columns),
    ]
      .filter((columns) => columns.length > 0)
      .map((columns) => ({ kind: 'key', columns }));
    const indexes = table.indexes.flatMap((index): UniqueStructure[] => {
      if (!index.unique) return [];
      if (index.columns === undefined) {
        return index.expression === undefined
          ? []
          : [{ kind: 'expression-index', expression: index.expression }];
      }
      return [
        {
          kind: 'index',
          columns: index.columns.map(indexColumnName),
          where: index.where,
        },
      ];
    });
    return [...keys, ...indexes];
  });
}

/** The column sets a row can collide on when an insert skips on any unique structure: every unique key and every unique index over columns, partial ones included, and an empty set for each unique index over an expression, which any row may collide on, since the ORM cannot tell which columns the expression reads. */
export function resolveSkipConflictColumnSets(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): readonly (readonly string[])[] {
  return uniqueStructuresOf(contract, namespaceId, tableName).map((structure) =>
    structure.kind === 'expression-index' ? [] : structure.columns,
  );
}

/** Whether `criterion` gives a value to every field of a unique key of the model, or of the variant `variantValue` when the collection is narrowed to it, whose own table has keys of its own. */
export function hasCompleteUniqueKey(
  contract: Contract<SqlStorage>,
  collectionNamespaceId: string,
  collectionModelName: string,
  variantValue: string | undefined,
  criterion: unknown,
): boolean {
  if (typeof criterion !== 'object' || criterion === null || Array.isArray(criterion)) {
    return false;
  }
  const [namespaceId, modelName] = addressedModel(
    contract,
    collectionNamespaceId,
    collectionModelName,
    variantValue,
  );
  const fields = getModelFields(contract, namespaceId, modelName);
  const fieldColumns = getModelFieldColumns(contract, namespaceId, modelName);
  const given: FieldColumn[] = [];
  assertFilter(criterion, { model: modelName, method: 'whereUnique' });
  for (const [fieldName, value] of Object.entries(criterion)) {
    columnOfCallerField(contract, namespaceId, fieldColumns, modelName, fieldName);
    const field = fields[fieldName];
    if (value !== null && !isExpression(value) && field !== undefined) given.push(field);
  }
  return given.some(({ namespaceId: tableNamespaceId, table }) => {
    const columns = new Set(
      given
        .filter((field) => field.namespaceId === tableNamespaceId && field.table === table)
        .map(({ column }) => column),
    );
    return resolveUniqueKeyColumnSets(contract, tableNamespaceId, table).some((key) =>
      key.every((column) => columns.has(column)),
    );
  });
}

/** Whether the contract gives the column an `autoincrement()` default, so the database numbers its value itself. */
export function isAutoIncrementColumn(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
  column: string,
): boolean {
  const columnDefault = storageTableForContract(contract, namespaceId, tableName).columns[column]
    ?.default;
  return columnDefault?.kind === 'function' && columnDefault.expression === 'autoincrement()';
}

export function assertReturningCapability(contract: Contract<SqlStorage>, action: string): void {
  if (hasContractCapability(contract, 'db.returning')) {
    return;
  }

  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(`\`${action}\``, ['db.returning']),
    {
      meta: { capability: 'returning', action },
    },
  );
}

export function assertInsertConflictSkipCapability(
  contract: Contract<SqlStorage>,
  action: string,
  targeted: boolean,
): void {
  requireCapability(contract, action, 'db.insertOnConflictSkip');
  requireCapability(
    contract,
    action,
    targeted ? 'db.insertOnConflictTarget' : 'db.insertOnConflictWithoutTarget',
  );
}

function requireCapability(
  contract: Contract<SqlStorage>,
  action: string,
  capability: string,
): void {
  if (hasContractCapability(contract, capability)) return;

  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(`\`${action}\``, [capability]),
    { meta: { capability: capability.slice(capability.indexOf('.') + 1), action } },
  );
}

/**
 * The column sets a conflict clause can name: the primary key, each unique constraint, and each unique index over plain columns, partial ones included. An expression unique index needs its expression in the clause, so it is left out.
 */
export function resolveConflictTargetColumnSets(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): readonly (readonly string[])[] {
  return uniqueStructuresOf(contract, namespaceId, tableName).flatMap((structure) =>
    structure.kind === 'expression-index' ? [] : [structure.columns],
  );
}

/**
 * The predicate of the partial unique index that `columns` name, if that is the only unique structure they match. A key or non-partial unique index with the same columns needs no predicate, and an ambiguous match is refused.
 */
export function resolveConflictTargetWhere(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
  columns: readonly string[],
): string | undefined {
  if (columns.length === 0) return undefined;
  const named = new Set(columns);
  const matching = uniqueStructuresOf(contract, namespaceId, tableName).filter(
    (structure) =>
      structure.kind !== 'expression-index' &&
      structure.columns.length === columns.length &&
      structure.columns.every((column) => named.has(column)),
  );
  if (
    matching.some(
      (structure) =>
        structure.kind === 'key' || (structure.kind === 'index' && structure.where === undefined),
    )
  ) {
    return undefined;
  }
  const predicates = [
    ...new Set(
      matching.flatMap((structure) =>
        structure.kind === 'index' && structure.where !== undefined ? [structure.where] : [],
      ),
    ),
  ];
  if (predicates.length === 0) return undefined;
  if (predicates.length > 1) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `conflictOn for table "${tableName}" names columns (${columns.join(', ')}) shared by more than one partial unique index, so the conflict target is ambiguous`,
      {
        meta: {
          table: tableName,
          columns: [...columns],
          problem: 'conflict-on-ambiguous-partial-index',
        },
      },
    );
  }
  return predicates[0];
}

/**
 * The columns of the conflict target whose fields `conflictOn` names, in the order given. Refuses a value that is not a list, an empty list, and a list that is not exactly the fields of one conflict target.
 */
export function resolveInsertConflictColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  action: string,
  conflictOn: unknown,
  onConflict: 'update' | NestedCreateConflictAction,
): string[] {
  const fieldColumns = getModelFieldColumns(contract, namespaceId, modelName);
  const tableName = resolveModelTableName(contract, namespaceId, modelName);
  const keys = resolveConflictTargetColumnSets(contract, namespaceId, tableName);
  const columnFields = getModelColumnFields(contract, namespaceId, modelName);
  const keysText = () => keyListText(keys, columnFields);
  const takes = `${action} on model "${modelName}" takes conflictOn as a list of the field names of one unique key, such as ['email']`;
  if (!Array.isArray(conflictOn)) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `${takes}, not ${kindOf(conflictOn)}. The keys of the model: ${keysText()}.`,
      { meta: { action, model: modelName, problem: 'conflict-on-not-a-list' } },
    );
  }
  const notAName = conflictOn.findIndex((fieldName: unknown) => typeof fieldName !== 'string');
  if (notAName !== -1) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `${takes}, but element ${notAName} is ${kindOf(conflictOn[notAName])}. The keys of the model: ${keysText()}.`,
      { meta: { action, model: modelName, problem: 'conflict-on-not-a-list', index: notAName } },
    );
  }
  if (conflictOn.length === 0) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `${action} on model "${modelName}" takes no empty conflictOn. Leave conflictOn out to ${whenOmitted[onConflict]}, or name the fields of one key: ${keysText()}.`,
      { meta: { action, model: modelName, problem: 'conflict-on-empty' } },
    );
  }
  const columns = conflictOn.map((fieldName: string) =>
    columnOfCallerField(contract, namespaceId, fieldColumns, modelName, fieldName),
  );
  const named = new Set(columns);
  const isKey = keys.some(
    (key) =>
      key.length === columns.length &&
      named.size === columns.length &&
      key.every((column) => named.has(column)),
  );
  if (!isKey) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `conflictOn of ${action} on model "${modelName}" names (${conflictOn.join(', ')}), which is not the primary key, a unique constraint or a unique index of the model. Name the fields of exactly one of its keys: ${keysText()}.`,
      {
        meta: {
          action,
          model: modelName,
          problem: 'conflict-on-not-a-key',
          conflictOn: [...conflictOn],
          keys: keys.map((key) => key.map((column) => keyFieldName(columnFields, column))),
        },
      },
    );
  }
  return columns;
}

const whenOmitted = {
  update: 'resolve conflicts on the primary key',
  skip: 'skip on any unique key of the table',
  connect: 'connect on the primary key',
} as const satisfies Record<'update' | NestedCreateConflictAction, string>;

function kindOf(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'number') return 'a number';
  return typeof value;
}

function keyFieldName(columnFields: Readonly<Record<string, string>>, column: string): string {
  return Object.hasOwn(columnFields, column) ? (columnFields[column] ?? column) : column;
}

function keyListText(
  keys: readonly (readonly string[])[],
  columnFields: Readonly<Record<string, string>>,
): string {
  return keys.length === 0
    ? 'none'
    : keys
        .map(
          (key) => `[${key.map((column) => `'${keyFieldName(columnFields, column)}'`).join(', ')}]`,
        )
        .join(', ');
}

export function assertDistinctOnCapability(
  contract: Contract<SqlStorage>,
  methodName: string,
): void {
  if (hasContractCapability(contract, 'db.distinctOn')) {
    return;
  }

  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(`\`${methodName}()\``, ['db.distinctOn']),
    { meta: { capability: 'db.distinctOn', method: methodName } },
  );
}

export function assertLockCapability(
  contract: Contract<SqlStorage>,
  capability: string,
  methodName: string,
): void {
  if (hasContractCapability(contract, capability)) {
    return;
  }

  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(`\`${methodName}()\``, [capability]),
    {
      meta: { capability, method: methodName },
    },
  );
}

export function supportsDefaultInInsert(contract: Contract<SqlStorage>): boolean {
  return hasContractCapability(contract, 'db.defaultInInsert');
}

/** Whether `contract` requires `capability`. */
export function hasContractCapability(contract: Contract<SqlStorage>, capability: string): boolean {
  return contract.requiredCapabilities.includes(capability);
}

export function isToOneCardinality(cardinality: RelationCardinalityTag | undefined): boolean {
  return cardinality === '1:1' || cardinality === 'N:1';
}
