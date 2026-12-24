import { indexColumnName } from '@internal/sql-schema-ir/naming';
import type { TableProperties } from './contract-definition';

/** The column sets that are unique in a table on their own: its primary key, each unique constraint, and each unique index over plain columns with no `where`. */
export function uniqueColumnSets(
  table: Pick<TableProperties, 'id' | 'uniques' | 'indexes'>,
): readonly (readonly string[])[] {
  return [
    ...(table.id !== undefined ? [table.id.columns] : []),
    ...(table.uniques ?? []).map((unique) => unique.columns),
    ...(table.indexes ?? []).flatMap((index) =>
      index.unique === true && index.columns !== undefined && index.where === undefined
        ? [index.columns.map(indexColumnName)]
        : [],
    ),
  ];
}

/** Whether `columns` are exactly one of the unique column sets, in any order. A larger or a smaller set does not count. */
export function columnsAreUnique(
  columns: readonly string[],
  uniqueSets: readonly (readonly string[])[],
): boolean {
  const key = new Set(columns);
  return uniqueSets.some(
    (unique) => unique.length === key.size && unique.every((column) => key.has(column)),
  );
}
