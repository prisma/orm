import type { Contract } from '@internal/contract/types';
import type { SqlStorage, StorageColumn } from '@internal/sql-contract/types';
import { ProjectionItem, sharedItems } from '@internal/sql-relational-core/ast';
import { codecRefForStorageColumn } from '@internal/sql-relational-core/family-wiring';
import type { AliasedTable } from './table-scope';

export const trialItems = (process.env['TRIAL'] ?? '').includes('p');
const items = new WeakMap<StorageColumn, ProjectionItem>();

/** The projection of a table's column under its own name, made once per column of a table that has no other alias. */
export function columnItem(
  contract: Contract<SqlStorage>,
  table: AliasedTable,
  column: string,
): ProjectionItem {
  const { namespaceId, tableName } = table.storage;
  const make = () =>
    ProjectionItem.of(
      column,
      table.column(column),
      codecRefForStorageColumn(contract.storage, namespaceId, tableName, column),
    );
  const stored =
    contract.storage.namespaces[namespaceId]?.entries.table?.[tableName]?.columns[column];
  if (!trialItems || table.alias !== tableName || stored === undefined) return make();
  let item = items.get(stored);
  if (item === undefined) {
    item = make();
    sharedItems.add(item);
    items.set(stored, item);
  }
  return item;
}
