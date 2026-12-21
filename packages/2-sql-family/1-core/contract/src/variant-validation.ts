import { ContractValidationError } from '@internal/contract/contract-validation-error';
import type { Contract, ContractModel, ScalarFieldType } from '@internal/contract/types';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { blindCast } from '@internal/utils/casts';
import { nonEmptyTypeParams } from './ir/storage-type-instance';
import type { SqlModelStorage, SqlStorage, StorageColumn, StorageTable } from './types';

interface ModelEntry {
  readonly namespaceId: string;
  readonly modelName: string;
  readonly model: ContractModel;
  readonly storage: SqlModelStorage;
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
      storage: blindCast<SqlModelStorage, 'model storage validated by ModelStorageSchema'>(
        model.storage,
      ),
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
    name === undefined ? undefined : ownEntry(tableOf(contract, entry.storage)?.columns, name);
  return name === undefined || column === undefined ? undefined : { name, column };
}

const label = (entry: Pick<ModelEntry, 'namespaceId' | 'modelName'>) =>
  `"${entry.namespaceId}:${entry.modelName}"`;
const tableLabel = (storage: SqlModelStorage) => `"${storage.namespaceId}.${storage.table}"`;

function describeType(codecId: string, typeParams: Record<string, unknown> | undefined): string {
  const params = nonEmptyTypeParams(typeParams);
  return params === undefined ? `"${codecId}"` : `"${codecId}" ${canonicalizeJson(params)}`;
}

function scalarTypeOf(model: ContractModel, fieldName: string): ScalarFieldType | undefined {
  const type = ownEntry(model.fields, fieldName)?.type;
  return type?.kind === 'scalar' ? type : undefined;
}

/**
 * Every scalar field has the codec of the column it maps, and the column's type parameters when it states any, so what the client decodes is what the column stores. A field that states none, such as an enum field whose values its value set holds, takes the column's. Throws `ContractValidationError` on the first field that differs.
 */
function validateFieldCodecsMatchColumns(contract: Contract<SqlStorage>): void {
  for (const entry of modelEntries(contract)) {
    for (const fieldName of Object.keys(entry.model.fields)) {
      const type = scalarTypeOf(entry.model, fieldName);
      const mapped = columnOf(contract, entry, fieldName);
      if (type === undefined || mapped === undefined) continue;
      const statesParams = nonEmptyTypeParams(type.typeParams) !== undefined;
      const fieldType = describeType(type.codecId, type.typeParams);
      const columnType = describeType(mapped.column.codecId, mapped.column.typeParams);
      const columnTypeAsStated = statesParams
        ? columnType
        : describeType(mapped.column.codecId, undefined);
      if (fieldType === columnTypeAsStated) continue;
      throw new ContractValidationError(
        `Model ${label(entry)} field "${fieldName}" has codec ${fieldType}, but its column "${mapped.name}" of table ${tableLabel(entry.storage)} has codec ${columnType}. A field has the codec of its column.`,
        'storage',
        { modelName: entry.modelName, fieldName, columnName: mapped.name },
      );
    }
  }
}

/**
 * What polymorphic storage cannot honour: a variant field with the name of a base field; on a variant that shares its base's table, a field on a column a base field maps, a column two variants give different types, and an `autoincrement()` column; and a variant with a table of its own whose base table has no primary key to join on. Throws `ContractValidationError` on the first.
 */
function validateVariantStorage(contract: Contract<SqlStorage>): void {
  const entries = modelEntries(contract);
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

    for (const fieldName of Object.keys(entry.model.fields)) {
      if (Object.hasOwn(base.model.fields, fieldName)) {
        throw new ContractValidationError(
          `Variant model ${label(entry)} field "${fieldName}" has the name of a field of its base model ${label(base)}. A variant inherits every field of its base; remove the field from the variant.`,
          'domain',
          { modelName: entry.modelName, baseModelName: base.modelName, fieldName },
        );
      }
    }

    if (!sharesTable) {
      if (tableOf(contract, base.storage)?.primaryKey === undefined) {
        throw new ContractValidationError(
          `Variant model ${label(entry)} has table ${tableLabel(entry.storage)} of its own, but table ${tableLabel(base.storage)} of its base model ${label(base)} has no primary key to join its rows on.`,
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
      const type = scalarTypeOf(entry.model, fieldName);
      if (type === undefined) continue;
      const key = JSON.stringify([entry.storage.namespaceId, entry.storage.table, mapped.name]);
      const earlier = sharedColumnOwners.get(key);
      if (earlier === undefined) {
        sharedColumnOwners.set(key, { entry, field: fieldName });
        continue;
      }
      const earlierType = scalarTypeOf(earlier.entry.model, earlier.field);
      if (earlierType === undefined) continue;
      const thisType = describeType(type.codecId, type.typeParams);
      const otherType = describeType(earlierType.codecId, earlierType.typeParams);
      if (thisType === otherType) continue;
      throw new ContractValidationError(
        `Variant models ${label(earlier.entry)} and ${label(entry)} share table ${tableLabel(entry.storage)} and give its column "${mapped.name}" different types: field "${earlier.field}" has codec ${otherType}, and field "${fieldName}" has codec ${thisType}. A column has one type.`,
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
 * What an application's own contract must hold beyond its structure: the polymorphic storage it can honour, and each field with its column's codec. A contract source refuses these as it builds the contract, and the runtime checks a `contract.json` it loads. A migration snapshot is not checked: it records a contract that was valid when it was written, and the migration tools read it to plan the change that fixes it. Throws `ContractValidationError` on the first.
 */
export function validateSqlContractShapes(contract: Contract<SqlStorage>): void {
  validateVariantStorage(contract);
  validateFieldCodecsMatchColumns(contract);
}
