import { ContractValidationError } from '@internal/contract/contract-validation-error';
import type { Contract, ContractModel } from '@internal/contract/types';
import { blindCast } from '@internal/utils/casts';
import { missingBaseKeyLink } from './base-key-link';
import { describeSqlFieldType, type SqlFieldType, sameSqlFieldType } from './field-type';
import { nonEmptyTypeParams } from './ir/storage-type-instance';
import { isSqlViewModelStorage, modelSourceName, modelSourceOf } from './model-source';
import type {
  SqlModelStorage,
  SqlStorage,
  SqlTableOrViewModelStorage,
  StorageColumn,
  StorageTable,
} from './types';

interface ModelEntry<Storage = SqlTableOrViewModelStorage> {
  readonly namespaceId: string;
  readonly modelName: string;
  readonly model: ContractModel;
  readonly storage: Storage;
}

function ownEntry<Entry>(
  entries: Readonly<Record<string, Entry>> | undefined,
  name: string,
): Entry | undefined {
  return entries !== undefined && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

function modelEntries(contract: Contract<SqlStorage>): readonly ModelEntry[] {
  return Object.entries(contract.domain.namespaces).flatMap(([namespaceId, namespace]) =>
    Object.entries(namespace.models).map(([modelName, model]) => ({
      namespaceId,
      modelName,
      model,
      storage: blindCast<
        SqlTableOrViewModelStorage,
        'model storage validated by ModelStorageSchema'
      >(model.storage),
    })),
  );
}

function tableOf(
  contract: Contract<SqlStorage>,
  storage: SqlModelStorage,
): StorageTable | undefined {
  const raw = ownEntry(
    ownEntry(contract.storage.namespaces, storage.namespaceId)?.entries.table,
    storage.table,
  );
  return raw === undefined
    ? undefined
    : blindCast<StorageTable, 'table entry in structurally validated SQL storage'>(raw);
}

function columnOf(
  contract: Contract<SqlStorage>,
  entry: ModelEntry,
  fieldName: string,
): { readonly name: string; readonly column: StorageColumn } | undefined {
  const name = ownEntry(entry.storage.fields, fieldName)?.column;
  const column =
    name === undefined
      ? undefined
      : ownEntry(modelSourceOf(contract.storage, entry.storage)?.columns, name);
  return name === undefined || column === undefined ? undefined : { name, column };
}

const label = (entry: Pick<ModelEntry, 'namespaceId' | 'modelName'>) =>
  `"${entry.namespaceId}:${entry.modelName}"`;
const tableLabel = (storage: SqlModelStorage) => `"${storage.namespaceId}.${storage.table}"`;

function sourceLabel(storage: SqlTableOrViewModelStorage): string {
  const { entityKind, name } = modelSourceName(storage);
  return `${entityKind} "${storage.namespaceId}.${name}"`;
}

const storedInTable = (entry: ModelEntry): entry is ModelEntry<SqlModelStorage> =>
  !isSqlViewModelStorage(entry.storage);

/** A domain field's type, or `undefined` for a union field, which no column type describes. */
function fieldTypeOf(model: ContractModel, fieldName: string): SqlFieldType | undefined {
  const field = ownEntry(model.fields, fieldName);
  if (field === undefined) return undefined;
  const many = field.many !== undefined && field.many !== false;
  if (field.type.kind === 'valueObject') {
    return { kind: 'valueObject', valueObjectName: field.type.entityName, many };
  }
  if (field.type.kind !== 'scalar') return undefined;
  return {
    kind: 'scalar',
    codecId: field.type.codecId,
    typeParams: field.type.typeParams,
    many,
    enumName: field.valueSet?.entityName,
  };
}

/** The type a column gives a scalar field, as the field states it: type parameters and an enum only when the field states them, since a field that states none takes its column's. */
function columnTypeFor(
  field: Extract<SqlFieldType, { kind: 'scalar' }>,
  column: StorageColumn,
): SqlFieldType {
  return {
    kind: 'scalar',
    codecId: column.codecId,
    typeParams: nonEmptyTypeParams(field.typeParams) === undefined ? undefined : column.typeParams,
    many: column.many !== undefined && column.many !== false,
    enumName: field.enumName === undefined ? undefined : column.valueSet?.entityName,
  };
}

/**
 * Every scalar field has the type of the column it maps: its codec, whether it is a list, and the column's type parameters and enum when the field states them. So what the client decodes is what the column stores. A value object field is not compared: its column holds the target's storage type for value objects. Throws `ContractValidationError` on the first field that differs.
 */
function validateFieldTypesMatchColumns(contract: Contract<SqlStorage>): void {
  for (const entry of modelEntries(contract)) {
    for (const fieldName of Object.keys(entry.model.fields)) {
      const type = fieldTypeOf(entry.model, fieldName);
      const mapped = columnOf(contract, entry, fieldName);
      if (type?.kind !== 'scalar' || mapped === undefined) continue;
      const columnType = columnTypeFor(type, mapped.column);
      if (sameSqlFieldType(type, columnType)) continue;
      throw new ContractValidationError(
        `Model ${label(entry)} field "${fieldName}" has type ${describeSqlFieldType(type)}, but its column "${mapped.name}" of ${sourceLabel(entry.storage)} has type ${describeSqlFieldType(columnType)}. A field has the type of its column.`,
        'storage',
        { modelName: entry.modelName, fieldName, columnName: mapped.name },
      );
    }
  }
}

/**
 * What polymorphic storage cannot honour: a variant field with the name of a base field; on a variant that shares its base's table, a field on a column a base field maps, a column two variants give different types, and an `autoincrement()` column; and a variant with a table of its own whose base table has no primary key to join on, whose own table does not have that key as its primary key with a foreign key to the base's, or with a field in the column of that key. Throws `ContractValidationError` on the first.
 */
function validateVariantStorage(contract: Contract<SqlStorage>): void {
  const entries = modelEntries(contract).filter(storedInTable);
  const entryOf = (namespaceId: string, modelName: string) =>
    entries.find((entry) => entry.namespaceId === namespaceId && entry.modelName === modelName);
  const sharedColumnOwners = new Map<
    string,
    { readonly entry: ModelEntry; readonly field: string }
  >();

  for (const entry of entries) {
    const baseRef = entry.model.base;
    const base = baseRef === undefined ? undefined : entryOf(baseRef.namespace, baseRef.model);
    if (base === undefined) continue;
    const sharesTable =
      entry.storage.namespaceId === base.storage.namespaceId &&
      entry.storage.table === base.storage.table;

    const baseNames = new Set([
      ...Object.keys(base.model.fields),
      ...Object.keys(base.model.relations),
    ]);
    for (const fieldName of [
      ...Object.keys(entry.model.fields),
      ...Object.keys(entry.model.relations),
    ]) {
      if (baseNames.has(fieldName)) {
        throw new ContractValidationError(
          `Variant model ${label(entry)} field "${fieldName}" has the name of a field or relation of its base model ${label(base)}. A variant inherits every field and relation of its base; remove it from the variant, or give it another name.`,
          'domain',
          { modelName: entry.modelName, baseModelName: base.modelName, fieldName },
        );
      }
    }

    if (!sharesTable) {
      const baseKey = tableOf(contract, base.storage)?.primaryKey;
      if (baseKey === undefined) {
        throw new ContractValidationError(
          `Variant model ${label(entry)} has table ${tableLabel(entry.storage)} of its own, but table ${tableLabel(base.storage)} of its base model ${label(base)} has no primary key to join its rows on.`,
          'storage',
          { modelName: entry.modelName, baseModelName: base.modelName },
        );
      }
      for (const fieldName of Object.keys(entry.model.fields)) {
        const mapped = columnOf(contract, entry, fieldName);
        if (mapped === undefined || !baseKey.columns.includes(mapped.name)) continue;
        throw new ContractValidationError(
          `Variant model ${label(entry)} field "${fieldName}" maps column "${mapped.name}" of table ${tableLabel(entry.storage)}, which holds the key of its base model ${label(base)} that the table joins on. A variant inherits that key; remove the field from the variant, or give it a column of its own.`,
          'storage',
          { modelName: entry.modelName, baseModelName: base.modelName, fieldName },
        );
      }
      const table = tableOf(contract, entry.storage);
      const missing =
        table === undefined
          ? undefined
          : missingBaseKeyLink(table, {
              namespaceId: base.storage.namespaceId,
              tableName: base.storage.table,
              keyColumns: baseKey.columns,
            });
      if (missing !== undefined) {
        const columns = baseKey.columns.map((column) => `"${column}"`).join(', ');
        const lacks =
          missing === 'primaryKey'
            ? `its primary key is not the key of table ${tableLabel(base.storage)}, ${columns}`
            : `it has no foreign key on ${columns} to the key of table ${tableLabel(base.storage)}`;
        throw new ContractValidationError(
          `Variant model ${label(entry)} has table ${tableLabel(entry.storage)} of its own, but ${lacks}, so its rows are not joined to those of its base model ${label(base)}.`,
          'storage',
          { modelName: entry.modelName, baseModelName: base.modelName },
        );
      }
      continue;
    }

    const baseFieldOfColumn = new Map(
      Object.entries(base.storage.fields).map(([field, { column }]) => [column, field]),
    );
    for (const fieldName of Object.keys(entry.model.fields)) {
      const mapped = columnOf(contract, entry, fieldName);
      if (mapped === undefined) continue;
      const where = `maps column "${mapped.name}" of table ${tableLabel(entry.storage)}`;
      const baseField = baseFieldOfColumn.get(mapped.name);
      if (baseField !== undefined) {
        throw new ContractValidationError(
          `Variant model ${label(entry)} field "${fieldName}" ${where}, which field "${baseField}" of its base model ${label(base)} maps. Give the variant field a column of its own.`,
          'storage',
          { modelName: entry.modelName, baseModelName: base.modelName, fieldName },
        );
      }
      const { default: columnDefault } = mapped.column;
      if (columnDefault?.kind === 'function' && columnDefault.expression === 'autoincrement()') {
        throw new ContractValidationError(
          `Variant model ${label(entry)} field "${fieldName}" ${where}, which it shares with its base model ${label(base)}, and the column has an autoincrement() default. The column holds null for the rows of other variants, which a sequence-backed column cannot; declare the field on the base model, or give the variant a table of its own.`,
          'storage',
          { modelName: entry.modelName, baseModelName: base.modelName, fieldName },
        );
      }
      const type = fieldTypeOf(entry.model, fieldName);
      if (type === undefined) continue;
      const key = JSON.stringify([entry.storage.namespaceId, entry.storage.table, mapped.name]);
      const earlier = sharedColumnOwners.get(key);
      if (earlier === undefined) {
        sharedColumnOwners.set(key, { entry, field: fieldName });
        continue;
      }
      const earlierType = fieldTypeOf(earlier.entry.model, earlier.field);
      if (earlierType === undefined || sameSqlFieldType(type, earlierType)) continue;
      throw new ContractValidationError(
        `Variant models ${label(earlier.entry)} and ${label(entry)} share table ${tableLabel(entry.storage)} and give its column "${mapped.name}" different types: field "${earlier.field}" has type ${describeSqlFieldType(earlierType)}, and field "${fieldName}" has type ${describeSqlFieldType(type)}. A column has one type.`,
        'storage',
        {
          modelName: entry.modelName,
          otherModelName: earlier.entry.modelName,
          columnName: mapped.name,
        },
      );
    }
  }
}

/**
 * What a contract the runtime runs must hold beyond its structure, which {@link validateSqlContractFully} checks: each field with its column's type, and only the polymorphic storage the runtime can honour. A contract source refuses these as it builds the contract, and the runtime checks a `contract.json` it loads. A migration snapshot is not checked: it records a contract that was valid when it was written, and the migration tools read it to plan the change that fixes it. Throws `ContractValidationError` on the first.
 */
export function validateSqlFieldsAndVariantStorage(contract: Contract<SqlStorage>): void {
  validateVariantStorage(contract);
  validateFieldTypesMatchColumns(contract);
}
