import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ColumnRef } from '@internal/sql-relational-core/ast';
import {
  addressedModel,
  addressedName,
  callerFieldUnknown,
  type FieldColumn,
  getModelAndEveryVariantFieldColumns,
  getModelFieldColumns,
  getModelFields,
  getOwnFieldColumns,
  resolvePolymorphismInfo,
} from './collection-contract';
import { type CollectionTables, columnKey } from './collection-tables';
import { ormError } from './orm-errors';
import type { AliasedTable } from './table-scope';
import { describeGiven, isFilterObject, isPromise } from './undefined-values';

export interface CollectionColumn {
  readonly table: AliasedTable;
  readonly column: string;
}

/**
 * The table and column of a field a caller named on a collection: a field of the model, or, on a collection narrowed to a variant, a field of the variant, on the variant's own table when it has one. A name that is neither is refused with `ORM.FIELD_UNKNOWN`, naming the variant's model on a narrowed collection.
 */
export function callerColumn(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tables: Pick<CollectionTables, 'root' | 'variants'>,
  variantValue: string | undefined,
  fieldName: string,
): CollectionColumn {
  const field = callerField(contract, namespaceId, modelName, variantValue, fieldName);
  const variantTable = variantValue === undefined ? undefined : tables.variants.get(variantValue);
  const inVariantTable =
    variantTable !== undefined &&
    variantTable.storage.namespaceId === field.namespaceId &&
    variantTable.storage.tableName === field.table;
  return { table: inVariantTable ? variantTable : tables.root, column: field.column };
}

/** The table and column of a field a caller named, as `callerColumn` resolves it, without the collection's aliased tables. */
export function callerField(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  variantValue: string | undefined,
  fieldName: string,
): FieldColumn {
  const [addressedNamespaceId, addressed] = addressedModel(
    contract,
    namespaceId,
    modelName,
    variantValue,
  );
  const fields = getModelFields(contract, addressedNamespaceId, addressed);
  const field = Object.hasOwn(fields, fieldName) ? fields[fieldName] : undefined;
  if (field === undefined) {
    throw callerFieldUnknown(
      contract,
      addressedNamespaceId,
      getModelFieldColumns(contract, addressedNamespaceId, addressed),
      addressed,
      fieldName,
    );
  }
  return field;
}

/** The columns of the fields `groupBy`, `distinct` and `distinctOn` name, each on the table that holds it. */
export function mapFieldsToColumnRefs(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tables: Pick<CollectionTables, 'root' | 'variants'>,
  variantValue: string | undefined,
  fieldNames: readonly string[],
): ColumnRef[] {
  return fieldNames.map((fieldName) => {
    const { table, column } = callerColumn(
      contract,
      namespaceId,
      modelName,
      tables,
      variantValue,
      fieldName,
    );
    return table.column(column);
  });
}

/** The columns a `select` names, each as `columnKey` names it: the narrowed variant's fields too, or, when the collection is not narrowed, every variant's fields, each name reading every column a variant maps it to. See `getModelAndVariantFieldColumns` for why `select` accepts more than other surfaces. */
export function mapSelectedFieldsToColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tables: Pick<CollectionTables, 'root' | 'variants'>,
  variantValue: string | undefined,
  fieldNames: readonly string[],
): string[] {
  if (variantValue !== undefined) {
    return mapFieldsToColumnRefs(
      contract,
      namespaceId,
      modelName,
      tables,
      variantValue,
      fieldNames,
    ).map((ref) => columnKey(tables.root, ref));
  }
  const fieldColumns = getModelAndEveryVariantFieldColumns(contract, namespaceId, modelName);
  const modelColumns = getModelFieldColumns(contract, namespaceId, modelName);
  const variants = [
    ...(resolvePolymorphismInfo(contract, namespaceId, modelName)?.variants.values() ?? []),
  ];
  return fieldNames.flatMap((fieldName) => {
    if (!Object.hasOwn(fieldColumns, fieldName))
      throw callerFieldUnknown(contract, namespaceId, fieldColumns, modelName, fieldName);
    const modelColumn = ownColumn(modelColumns, fieldName);
    if (modelColumn !== undefined) return [modelColumn];
    const variantColumns = variants.flatMap((variant) => {
      const column = ownColumn(
        getOwnFieldColumns(contract, variant.namespaceId, variant.modelName),
        fieldName,
      );
      const table = tables.variants.get(variant.value) ?? tables.root;
      return column === undefined ? [] : [columnKey(tables.root, table.column(column))];
    });
    return [...new Set(variantColumns)];
  });
}

function ownColumn(
  fieldColumns: Readonly<Record<string, string>>,
  fieldName: string,
): string | undefined {
  return Object.hasOwn(fieldColumns, fieldName) ? fieldColumns[fieldName] : undefined;
}

/**
 * The cursor's values, keyed by the column each field maps, named as `columnKey` names it: a column of the root table by its name, and a column of a variant's own table with that table's alias, so that two tables' columns of one name stay apart.
 */
export function mapCursorValuesToColumns(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tables: Pick<CollectionTables, 'root' | 'variants'>,
  variantValue: string | undefined,
  cursorValues: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const model = addressedName(contract, namespaceId, modelName, variantValue);
  if (!isFilterObject(cursorValues)) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `Cannot page ${model}: cursor was given ${describeGiven(cursorValues)}, not an object of values`,
      {
        why: 'A cursor that is not an object of values would be left out, and the query would return the first page again.',
        nextActions: [
          {
            kind: 'user-choice',
            label: isPromise(cursorValues)
              ? 'Await the promise, and pass its result.'
              : 'Pass an object with a value for each field of the order, as in cursor({ id: lastId }).',
          },
        ],
        meta: {
          model,
          method: 'cursor',
          problem: cursorValues === undefined ? 'undefined-filter-value' : 'not-a-filter',
        },
      },
    );
  }
  const mappedCursor: Record<string, unknown> = {};

  for (const [fieldName, value] of Object.entries(cursorValues)) {
    const { table, column } = callerColumn(
      contract,
      namespaceId,
      modelName,
      tables,
      variantValue,
      fieldName,
    );
    if (value === undefined) {
      throw ormError(
        'ORM.CURSOR_VALUE_MISSING',
        `Cannot page ${model} from a cursor whose ${fieldName} is undefined`,
        {
          why: 'Leaving the field out would return the first page again.',
          nextActions: [
            {
              kind: 'user-choice',
              label: `If the cursor is required, check ${fieldName} before the query. If it is optional, write .with((q) => ${fieldName} !== undefined && q.cursor({ ${Object.keys(cursorValues).join(', ')} })), which returns the first page when there is no value.`,
            },
          ],
          meta: { model, field: fieldName, column, method: 'cursor' },
        },
      );
    }
    mappedCursor[columnKey(tables.root, table.column(column))] = value;
  }

  return mappedCursor;
}
