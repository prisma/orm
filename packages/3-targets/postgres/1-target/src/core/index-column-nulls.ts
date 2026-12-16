import type { IndexColumn } from '@internal/sql-schema-ir/naming';

export type IndexDirection = 'asc' | 'desc';
export type IndexNulls = 'first' | 'last';

export function defaultIndexNulls(direction: IndexDirection | undefined): IndexNulls {
  return direction === 'desc' ? 'first' : 'last';
}

export function withoutDefaultNulls(column: IndexColumn): IndexColumn {
  if (typeof column === 'string') return column;
  const { name, direction } = column;
  const nulls = column.nulls === defaultIndexNulls(direction) ? undefined : column.nulls;
  if (nulls === undefined) return direction === undefined ? name : { name, direction };
  return direction === undefined ? { name, nulls } : { name, direction, nulls };
}
