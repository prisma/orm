import type { Contract } from '@internal/contract/types';
import { indexColumnName } from '@internal/sql-contract/index-naming';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { cachedFor } from './contract-cache';
import { storageTableForContract } from './storage-resolution';
import type { TableStorageCoordinate } from './table-scope';

/** Whether an index or key that the contract knows can find the rows of a table by some of `columns`: one that begins with any of them. */
export function hasIndexFor(
  context: Pick<ExecutionContext<Contract<SqlStorage>>, 'contract' | 'foreignKeysAreIndexed'>,
  { namespaceId, tableName }: TableStorageCoordinate,
  columns: readonly string[],
): boolean {
  const { contract, foreignKeysAreIndexed = false } = context;
  const key = ['hasIndexFor', namespaceId, tableName, String(foreignKeysAreIndexed), ...columns];
  return cachedFor(contract, key, () => {
    const table = storageTableForContract(contract, namespaceId, tableName);
    const firstColumns = [
      table.primaryKey?.columns[0],
      ...table.uniques.map((unique) => unique.columns[0]),
      ...table.indexes.map(({ columns: [first] = [] }) => first && indexColumnName(first)),
      ...(foreignKeysAreIndexed ? table.foreignKeys.map(({ source }) => source.columns[0]) : []),
    ];
    return firstColumns.some((first) => first !== undefined && columns.includes(first));
  });
}
