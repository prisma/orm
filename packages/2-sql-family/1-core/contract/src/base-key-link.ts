import { isArrayEqual } from '@internal/utils/array-equal';
import type { ForeignKeyInput } from './ir/foreign-key';
import type { PrimaryKeyInput } from './ir/primary-key';

/** What a variant's own table lacks to be joined to its base's table: the base's key columns as its primary key, or a foreign key on them to the base's key. */
export type MissingBaseKeyLink = 'primaryKey' | 'foreignKey';

/** Finds what a variant's own table lacks to be joined to its base's table by the base's primary key, whose columns both tables name alike. Columns are compared in any order. */
export function missingBaseKeyLink(
  variantTable: {
    readonly primaryKey?: Pick<PrimaryKeyInput, 'columns'>;
    readonly foreignKeys?: ReadonlyArray<Pick<ForeignKeyInput, 'source' | 'target'>>;
  },
  base: {
    readonly namespaceId: string;
    readonly tableName: string;
    readonly keyColumns: readonly string[];
  },
): MissingBaseKeyLink | undefined {
  const key = [...base.keyColumns].sort();
  if (!isArrayEqual([...(variantTable.primaryKey?.columns ?? [])].sort(), key)) {
    return 'primaryKey';
  }
  const linked = (variantTable.foreignKeys ?? []).some(
    ({ source, target }) =>
      target.spaceId === undefined &&
      target.namespaceId === base.namespaceId &&
      target.tableName === base.tableName &&
      isArrayEqual(source.columns, target.columns) &&
      isArrayEqual([...source.columns].sort(), key),
  );
  return linked ? undefined : 'foreignKey';
}
