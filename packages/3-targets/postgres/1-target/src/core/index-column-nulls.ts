import { type IndexColumn, indexColumnWith } from '@internal/sql-schema-ir/naming';

export type IndexDirection = 'asc' | 'desc';
export type IndexNulls = 'first' | 'last';

export function defaultIndexNulls(direction: IndexDirection | undefined): IndexNulls {
  return direction === 'desc' ? 'first' : 'last';
}

export function withoutDefaultNulls(column: IndexColumn): IndexColumn {
  if (typeof column === 'string') return column;
  if (column.nulls !== defaultIndexNulls(column.direction)) return column;
  return indexColumnWith(column.name, { ...column, nulls: undefined });
}
