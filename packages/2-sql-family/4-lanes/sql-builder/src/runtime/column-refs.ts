import type { StorageColumn } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import type { Scope } from '../scope';

/** The columns of a table or view, each as the codec descriptor a raw row spec reads. */
export function columnRefsOf(
  columns: Readonly<Record<string, StorageColumn>>,
  scope: Scope,
): Readonly<Record<string, unknown>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(columns).map(([name, { codecId, nullable }]) => [
        name,
        { codecId, nullable, ...ifDefined('codec', scope.topLevel[name]?.codec) },
      ]),
    ),
  );
}
