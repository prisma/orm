import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { mysqlError } from '../errors';

export function unorderedIndexColumns(
  indexName: string,
  columns: readonly IndexColumn[],
): readonly string[] {
  return columns.map((column) => {
    if (typeof column !== 'string') {
      throw mysqlError(
        'CONTRACT.INDEX_INVALID',
        `Index "${indexName}" orders column "${column.name}", but the MySQL and MariaDB target does not support index column ordering yet.`,
        { meta: { indexName, column: column.name } },
      );
    }
    return indexColumnName(column);
  });
}
