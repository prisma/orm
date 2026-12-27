import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { sqliteError } from '../errors';
import { quoteIdentifier } from '../sql-utils';

export function refuseIndexNulls(indexName: string, columns: readonly IndexColumn[]): void {
  for (const column of columns) {
    if (typeof column === 'string' || column.nulls === undefined) continue;
    throw sqliteError(
      'CONTRACT.INDEX_INVALID',
      `Index "${indexName}" orders nulls in column "${column.name}", but SQLite cannot order nulls in an index.`,
      {
        why: 'SQLite has no NULLS FIRST or NULLS LAST for an index column: nulls sort first in an ascending column and last in a descending one.',
        nextActions: [
          {
            kind: 'user-choice',
            label: `Remove \`nulls\` from column "${column.name}" of index "${indexName}".`,
          },
        ],
        meta: { indexName, column: column.name },
      },
    );
  }
}

function indexColumnSql(column: IndexColumn): string {
  if (typeof column === 'string') return quoteIdentifier(column);
  const name = quoteIdentifier(column.name);
  return column.direction === undefined ? name : `${name} ${column.direction.toUpperCase()}`;
}

export function indexColumnList(indexName: string, columns: readonly IndexColumn[]): string {
  refuseIndexNulls(indexName, columns);
  return columns.map(indexColumnSql).join(', ');
}

export function writtenIndexColumn(column: IndexColumn): IndexColumn {
  if (typeof column === 'string' || column.direction === undefined) return indexColumnName(column);
  return { name: column.name, direction: column.direction };
}
