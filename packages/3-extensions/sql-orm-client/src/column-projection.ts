import type { Contract } from '@internal/contract/types';
import type { SqlStorage, StorageColumn } from '@internal/sql-contract/types';
import { ProjectionItem } from '@internal/sql-relational-core/ast';
import { codecRefForStorageColumn } from '@internal/sql-relational-core/family-wiring';
import { resolveTableForContract } from './storage-resolution';
import type { AliasedTable } from './table-scope';

const kept = new WeakMap<StorageColumn, ProjectionItem>();

/** A column of `table` projected under its own name. For a table that goes by its own name, as most do, it is made once per column and shared by every query. */
export function projectTableColumn(
  contract: Contract<SqlStorage>,
  table: AliasedTable,
  column: string,
): ProjectionItem {
  const { namespaceId, tableName } = table.storage;
  const columns = resolveTableForContract(contract, namespaceId, tableName)?.table.columns ?? {};
  const stored = Object.hasOwn(columns, column) ? columns[column] : undefined;
  const isShared = table.alias === tableName && Object.isFrozen(stored);
  const known = isShared && stored !== undefined ? kept.get(stored) : undefined;
  // A contract may use one column object in several places.
  if (
    known?.alias === column &&
    known.expr.kind === 'column-ref' &&
    known.expr.table === tableName
  ) {
    return known;
  }
  const codec = codecRefForStorageColumn(contract.storage, namespaceId, tableName, column);
  const item = ProjectionItem.of(column, table.column(column), codec);
  if (isShared && stored !== undefined && known === undefined) kept.set(stored, item);
  return item;
}
