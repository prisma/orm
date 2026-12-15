import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { postgresError } from '../errors';

export function unorderedIndexColumns(
  indexName: string,
  columns: readonly IndexColumn[],
): readonly string[] {
  return columns.map((column) => {
    if (typeof column !== 'string') {
      throw postgresError(
        'CONTRACT.INDEX_INVALID',
        `Index "${indexName}" orders column "${column.name}", but the Postgres target does not support index column ordering yet.`,
        { meta: { indexName, column: column.name } },
      );
    }
    return indexColumnName(column);
  });
}
