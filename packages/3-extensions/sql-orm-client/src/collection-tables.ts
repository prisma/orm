import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ColumnRef } from '@internal/sql-relational-core/ast';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  getAllTableColumns,
  POLYMORPHIC_DISCRIMINATOR_ALIAS,
  resolveModelTableName,
  resolvePolymorphismInfo,
} from './collection-contract';
import {
  type AliasedTable,
  createTableScope,
  type TableScope,
  type TableStorageCoordinate,
  untakenAlias,
} from './table-scope';

export interface CollectionTables {
  readonly scope: TableScope;
  readonly root: AliasedTable;
  readonly variants: ReadonlyMap<string, AliasedTable>;
}

/** Whether a read of a collection narrowed to `variantValue`, or to no variant, joins tables of variants. */
export function joinsVariantTables(
  { variants }: CollectionTables,
  variantValue: string | undefined,
): boolean {
  return variantValue === undefined ? variants.size > 0 : variants.has(variantValue);
}

function createModelTables(
  contract: Contract<SqlStorage>,
  scope: TableScope,
  namespaceId: string,
  modelName: string,
  tableName: string,
): CollectionTables {
  const root = scope.aliasTable({ namespaceId, tableName });
  const variants = new Map<string, AliasedTable>();
  const mtiVariants = resolvePolymorphismInfo(contract, namespaceId, modelName)?.mtiVariants ?? [];
  for (const variant of mtiVariants) {
    variants.set(
      variant.value,
      scope.aliasTable({ namespaceId: variant.namespaceId, tableName: variant.table }),
    );
  }
  return { scope, root, variants };
}

export function createCollectionTables(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  tableName: string = resolveModelTableName(contract, namespaceId, modelName),
): CollectionTables {
  return createModelTables(contract, createTableScope(), namespaceId, modelName, tableName);
}

export interface IncludeTables {
  readonly tables: CollectionTables;
  readonly junction: AliasedTable | undefined;
}

export function createIncludeTables(
  contract: Contract<SqlStorage>,
  parent: CollectionTables,
  relation: {
    readonly relatedNamespaceId: string;
    readonly relatedModelName: string;
    readonly relatedTableName: string;
    readonly through?: { readonly namespaceId: string; readonly table: string } | undefined;
  },
): IncludeTables {
  const scope = parent.scope.copy();
  const tables = createModelTables(
    contract,
    scope,
    relation.relatedNamespaceId,
    relation.relatedModelName,
    relation.relatedTableName,
  );
  const junction =
    relation.through === undefined
      ? undefined
      : scope.aliasTable({
          namespaceId: relation.through.namespaceId,
          tableName: relation.through.table,
        });
  return { tables, junction };
}

export function createStatementTables(storage: TableStorageCoordinate): CollectionTables {
  const scope = createTableScope();
  return { scope, root: scope.aliasTable(storage), variants: new Map() };
}

export function withScopeCopy(tables: CollectionTables): CollectionTables {
  return { ...tables, scope: tables.scope.copy() };
}

export function requireVariantTable(
  tables: Pick<CollectionTables, 'variants'>,
  variantValue: string,
): AliasedTable {
  const variantTable = tables.variants.get(variantValue);
  if (variantTable === undefined) {
    throw new InvariantError(`Collection state has no aliased table for variant "${variantValue}"`);
  }
  return variantTable;
}

/** The table of `tables` a column reference names by its alias. */
export function tableOfColumnRef(
  tables: Pick<CollectionTables, 'root' | 'variants'>,
  ref: { readonly table: string },
): AliasedTable {
  const table = [tables.root, ...tables.variants.values()].find(({ alias }) => alias === ref.table);
  if (table === undefined) {
    throw new InvariantError(
      `Column reference names table alias "${ref.table}", which the collection does not have`,
    );
  }
  return table;
}

/**
 * One name for a column of any of the collection's tables: its own name on the root table, and on another table, such as a variant's own table, a name prefixed with that table's alias, so that two tables' columns of one name stay apart.
 */
export function columnKey(root: Pick<AliasedTable, 'alias'>, ref: ColumnRef): string {
  return ref.table === root.alias ? ref.column : `${ref.table}__${ref.column}`;
}

/** The namespace and table name of the table that holds `ref`, or of the root table when there is no column. */
export function storageOfColumn(
  tables: Pick<CollectionTables, 'root' | 'variants'>,
  ref: { readonly table: string } | undefined,
): { readonly namespaceId: string; readonly tableName: string } {
  const { namespaceId, tableName } = (
    ref === undefined ? tables.root : tableOfColumnRef(tables, ref)
  ).storage;
  return { namespaceId, tableName };
}

export function tableAliases(
  tables: CollectionTables,
): ReadonlyMap<string, TableStorageCoordinate> {
  return new Map(
    [tables.root, ...tables.variants.values()].map((table) => [table.alias, table.storage]),
  );
}

export function variantColumnLabelPrefix(variantTable: AliasedTable): string {
  return `${variantTable.alias}__`;
}

export function variantColumnLabel(variantTable: AliasedTable, column: string): string {
  return `${variantColumnLabelPrefix(variantTable)}${column}`;
}

/** The name an include of `relationName` has in a storage row of `tables`, apart from the row's columns and its other includes. Names that differ only in case are one name to SQLite and MySQL, so they count as equal. */
export function includeAlias(
  contract: Contract<SqlStorage>,
  { root, variants }: CollectionTables,
  includes: readonly { readonly alias: string }[],
  relationName: string,
): string {
  const columnsOf = ({ storage }: AliasedTable) =>
    getAllTableColumns(contract, storage.namespaceId, storage.tableName);
  const taken = new Set(
    [
      ...columnsOf(root),
      ...[...variants.values()].flatMap((variant) =>
        columnsOf(variant).map((column) => variantColumnLabel(variant, column)),
      ),
      ...includes.map(({ alias }) => alias),
      POLYMORPHIC_DISCRIMINATOR_ALIAS,
    ].map((name) => name.toLowerCase()),
  );
  return untakenAlias(relationName, (alias) => taken.has(alias.toLowerCase()));
}
