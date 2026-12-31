import type { Contract } from '@internal/contract/types';
import { indexColumnName } from '@internal/sql-contract/index-naming';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { cachedFor } from './contract-cache';
import { storageTableForContract } from './storage-resolution';
import type { TableStorageCoordinate } from './table-scope';

/** Whether the table has an index, primary key or unique constraint in the contract whose first column is one of `columns`, so that the database can find rows by it. */
export function hasIndexStartingWithAny(
  context: Pick<ExecutionContext<Contract<SqlStorage>>, 'contract' | 'databaseIndexesForeignKeys'>,
  { namespaceId, tableName }: TableStorageCoordinate,
  columns: readonly string[],
): boolean {
  const { contract, databaseIndexesForeignKeys = false } = context;
  const key = [
    'hasIndexStartingWithAny',
    namespaceId,
    tableName,
    String(databaseIndexesForeignKeys),
    ...columns,
  ];
  return cachedFor(contract, key, () => {
    const table = storageTableForContract(contract, namespaceId, tableName);
    const firstColumns = [
      table.primaryKey?.columns[0],
      ...table.uniques.map((unique) => unique.columns[0]),
      ...table.indexes.map(({ columns: [first] = [] }) => first && indexColumnName(first)),
      ...(databaseIndexesForeignKeys
        ? table.foreignKeys.map(({ source }) => source.columns[0])
        : []),
    ];
    return firstColumns.some((first) => first !== undefined && columns.includes(first));
  });
}
