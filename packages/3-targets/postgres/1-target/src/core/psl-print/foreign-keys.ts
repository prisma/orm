import type { ForeignKey } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { defaultForeignKeyName } from '../default-constraint-names';
import { PostgresForeignKey } from '../postgres-foreign-key';
import {
  isVariantLinkForeignKey,
  type ModelWithTable,
  type VariantInfo,
} from './contract-model-index';
import { refuseStandaloneForeignKeyToOtherContractSpace } from './refusals';

/** Physical constraints without a client relation get their own native PSL block. */
export function standaloneForeignKeys(
  entry: ModelWithTable,
  variant: VariantInfo | undefined,
  travelled: ReadonlySet<ForeignKey>,
): readonly PostgresForeignKey[] {
  // The base owns this table and also accounts for its variants' relations.
  if (variant?.singleTable === true) return [];
  return entry.table.foreignKeys.flatMap((foreignKey) => {
    if (travelled.has(foreignKey) || isVariantLinkForeignKey(foreignKey, variant)) return [];
    refuseStandaloneForeignKeyToOtherContractSpace({
      namespaceId: entry.namespaceId,
      table: entry.tableName,
      space: foreignKey.target.spaceId,
    });
    return [
      new PostgresForeignKey({
        name: foreignKey.name ?? defaultForeignKeyName(entry.tableName, foreignKey.source.columns),
        namespaceId: entry.namespaceId,
        tableName: entry.tableName,
        columns: foreignKey.source.columns,
        references: {
          namespaceId: foreignKey.target.namespaceId,
          tableName: foreignKey.target.tableName,
          columns: foreignKey.target.columns,
        },
        ...ifDefined('onDelete', foreignKey.onDelete),
        ...ifDefined('onUpdate', foreignKey.onUpdate),
      }),
    ];
  });
}
