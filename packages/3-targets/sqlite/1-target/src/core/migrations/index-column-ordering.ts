import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { sqliteError } from '../errors';

export function unorderedIndexColumns(
  indexName: string,
  columns: readonly IndexColumn[],
): readonly string[] {
  return columns.map((column) => {
    if (typeof column !== 'string') {
      throw sqliteError(
        'CONTRACT.INDEX_INVALID',
        `Index "${indexName}" orders column "${column.name}", but the SQLite target does not support index column ordering yet.`,
        { meta: { indexName, column: column.name } },
      );
    }
    return indexColumnName(column);
  });
}
