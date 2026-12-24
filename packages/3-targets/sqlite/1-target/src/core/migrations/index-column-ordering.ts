import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { sqliteError } from '../errors';
import { quoteIdentifier } from '../sql-utils';

/** Refuses what an index column of this target cannot state: a nulls placement or an operator class. */
export function refuseUnsupportedIndexColumns(
  indexName: string,
  columns: readonly IndexColumn[],
): void {
  for (const column of columns) {
    if (typeof column === 'string') continue;
    if (column.opclass !== undefined) {
      throw sqliteError(
        'CONTRACT.INDEX_INVALID',
        `Index "${indexName}" gives column "${column.name}" the operator class "${column.opclass}", but SQLite has no operator classes.`,
        {
          why: 'An operator class is a PostgreSQL concept: it names the operators an index on the column serves.',
          fix: `Remove \`opclass\` from column "${column.name}" of index "${indexName}".`,
          meta: { indexName, column: column.name, opclass: column.opclass },
        },
      );
    }
    if (column.nulls === undefined) continue;
    throw sqliteError(
      'CONTRACT.INDEX_INVALID',
      `Index "${indexName}" orders nulls in column "${column.name}", but SQLite cannot order nulls in an index.`,
      {
        why: 'SQLite has no NULLS FIRST or NULLS LAST for an index column: nulls sort first in an ascending column and last in a descending one.',
        fix: `Remove \`nulls\` from column "${column.name}" of index "${indexName}".`,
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
  refuseUnsupportedIndexColumns(indexName, columns);
  return columns.map(indexColumnSql).join(', ');
}

export function writtenIndexColumn(column: IndexColumn): IndexColumn {
  if (typeof column === 'string' || column.direction === undefined) return indexColumnName(column);
  return { name: column.name, direction: column.direction };
}
