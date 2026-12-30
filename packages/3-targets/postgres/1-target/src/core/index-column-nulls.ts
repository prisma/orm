import type { IndexColumn } from '@internal/sql-schema-ir/naming';

export type IndexDirection = 'asc' | 'desc';
export type IndexNulls = 'first' | 'last';

export function defaultIndexNulls(direction: IndexDirection | undefined): IndexNulls {
  return direction === 'desc' ? 'first' : 'last';
}

export function withoutDefaultNulls(column: IndexColumn): IndexColumn {
  if (typeof column === 'string') return column;
  if (column.nulls !== defaultIndexNulls(column.direction)) return column;
  return column.direction === undefined
    ? column.name
    : { name: column.name, direction: column.direction };
}
