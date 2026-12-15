import type { IndexColumn } from '@internal/sql-schema-ir/naming';

export type IndexDirection = 'asc' | 'desc';
export type IndexNulls = 'first' | 'last';

export function defaultIndexNulls(direction: IndexDirection | undefined): IndexNulls {
  return direction === 'desc' ? 'first' : 'last';
}

export function withoutDefaultNulls(column: IndexColumn): IndexColumn {
  if (typeof column === 'string') return column;
  const { name, direction, nulls } = column;
  const keepNulls = nulls !== undefined && nulls !== defaultIndexNulls(direction);
  if (direction === undefined && !keepNulls) return name;
  return {
    name,
    ...(direction !== undefined && { direction }),
    ...(keepNulls && { nulls }),
  };
}
