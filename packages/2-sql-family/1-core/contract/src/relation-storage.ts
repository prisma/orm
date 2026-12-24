import type {
  Contract,
  ContractModel,
  ContractRelation,
  ContractToOneRelation,
} from '@internal/contract/types';
import { blindCast } from '@internal/utils/casts';
import { isSqlViewModelStorage, modelSourceOf } from './model-source';
import type { SqlStorage, SqlTableOrViewModelStorage, StorageTable } from './types';

export type SqlToOneRelationStorage = {
  /**
   * True for an N:1 relation, and for a 1:1 relation whose table declares a foreign key on
   * exactly its local columns pointing at the relation's target table. False for the back
   * side of a 1:1, which declares no such key.
   */
  readonly ownsForeignKey: boolean;
  /** One entry per local field; a column that cannot be resolved counts as nullable. */
  readonly columns: readonly { readonly name: string; readonly nullable: boolean }[];
};

function sameColumns(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((column, index) => column === right[index]);
}

function localColumnsOf(
  contract: Contract<SqlStorage>,
  modelStorage: SqlTableOrViewModelStorage,
  relation: ContractToOneRelation,
): SqlToOneRelationStorage['columns'] {
  const source = modelSourceOf(contract.storage, modelStorage);
  return relation.on.localFields.map((fieldName) => {
    const columnName = modelStorage.fields[fieldName]?.column;
    const column = columnName === undefined ? undefined : source?.columns[columnName];
    return { name: columnName ?? fieldName, nullable: column?.nullable ?? true };
  });
}

function targetStorageOf(
  contract: Contract<SqlStorage>,
  relation: ContractToOneRelation,
): SqlTableOrViewModelStorage | undefined {
  return blindCast<
    SqlTableOrViewModelStorage | undefined,
    'domain model storage is validated against the SQL model storage schema before this runs'
  >(contract.domain.namespaces[relation.to.namespace]?.models[relation.to.model]?.storage);
}

/** The foreign keys of the model's table. A view has none. */
function foreignKeysOf(
  contract: Contract<SqlStorage>,
  modelStorage: SqlTableOrViewModelStorage,
): StorageTable['foreignKeys'] {
  if (isSqlViewModelStorage(modelStorage)) return [];
  const table = blindCast<
    StorageTable | undefined,
    'storage table entries are validated against the storage table schema before this runs'
  >(contract.storage.namespaces[modelStorage.namespaceId]?.entries.table?.[modelStorage.table]);
  return table?.foreignKeys ?? [];
}

/**
 * The storage facts behind a same-space to-one relation's nullability: which side owns the
 * foreign key, and whether each local column is nullable.
 *
 * Ownership is matched on the full foreign-key coordinate — source columns, target table,
 * and target columns — never on source columns alone. Matching columns alone misattributes
 * ownership whenever a table carries an unrelated foreign key on the same columns, e.g. a
 * shared-PK 1:1 chain (class-table inheritance) where every table's primary key is also a
 * foreign key to its parent: the back-relation's local columns coincide with the table's
 * own upward foreign key and would be misclassified as owning it.
 */
export function resolveSqlToOneRelationStorage(
  contract: Contract<SqlStorage>,
  modelStorage: SqlTableOrViewModelStorage,
  relation: ContractToOneRelation,
): SqlToOneRelationStorage {
  const columns = localColumnsOf(contract, modelStorage, relation);
  const columnNames = columns.map((column) => column.name);
  const targetStorage = targetStorageOf(contract, relation);
  const targetTable =
    targetStorage === undefined || isSqlViewModelStorage(targetStorage)
      ? undefined
      : targetStorage.table;
  const targetColumns = relation.on.targetFields.map(
    (fieldName) => targetStorage?.fields[fieldName]?.column ?? fieldName,
  );
  const ownsForeignKey =
    relation.cardinality === 'N:1' ||
    foreignKeysOf(contract, modelStorage).some(
      (foreignKey) =>
        sameColumns(foreignKey.source.columns, columnNames) &&
        foreignKey.target.namespaceId === targetStorage?.namespaceId &&
        foreignKey.target.tableName === targetTable &&
        sameColumns(foreignKey.target.columns, targetColumns),
    );
  return { ownsForeignKey, columns };
}

/** What a foreign key of `relation` points at: a column for each target field, and the tables that may hold them. A model that inherits a field has it in the table of the base model that declares it. */
function foreignKeyTargetOf(
  contract: Contract<SqlStorage>,
  relation: ContractToOneRelation,
): {
  readonly tables: readonly { readonly namespaceId: string; readonly table: string }[];
  readonly columns: readonly string[];
} {
  const chain: SqlTableOrViewModelStorage[] = [];
  const seen = new Set<string>();
  let next: { readonly namespace: string; readonly model: string } | undefined = relation.to;
  while (next !== undefined) {
    const key = JSON.stringify([next.namespace, next.model]);
    if (seen.has(key)) break;
    seen.add(key);
    const model: ContractModel | undefined =
      contract.domain.namespaces[next.namespace]?.models[next.model];
    if (model === undefined) break;
    chain.push(
      blindCast<
        SqlTableOrViewModelStorage,
        'domain model storage is validated against the SQL model storage schema before this runs'
      >(model.storage),
    );
    next = model.base;
  }
  return {
    tables: chain.flatMap((storage) =>
      isSqlViewModelStorage(storage)
        ? []
        : [{ namespaceId: storage.namespaceId, table: storage.table }],
    ),
    columns: relation.on.targetFields.map(
      (name) =>
        chain.map(({ fields }) => fields[name]?.column).find((column) => column !== undefined) ??
        name,
    ),
  };
}

/** Whether both sides pair the same columns, in whatever order they list the pairs. */
function samePairs(
  left: readonly (readonly [string, string | undefined])[],
  right: readonly (readonly [string, string | undefined])[],
): boolean {
  const keys = new Set(right.map((pair) => JSON.stringify(pair)));
  return left.length === right.length && left.every((pair) => keys.has(JSON.stringify(pair)));
}

const pairsOf = (local: readonly string[], target: readonly string[]) =>
  local.map((column, index) => [column, target[index]] as const);

/**
 * Whether the contract declares a foreign key for a to-one relation: one on the relation's local columns to the columns it joins on. Without one, the related row can be missing even when every local column is required.
 *
 * The target of a cross-space relation is in another contract, so its key is matched by its space, namespace and columns; the relation names the columns there, as it has no fields to go by.
 */
export function relationHasForeignKey(
  contract: Contract<SqlStorage>,
  modelStorage: SqlTableOrViewModelStorage,
  relation: ContractToOneRelation,
): boolean {
  const localColumns = localColumnsOf(contract, modelStorage, relation).map(({ name }) => name);
  const { space, namespace } = relation.to;
  const target = space === undefined ? foreignKeyTargetOf(contract, relation) : undefined;
  const joined = pairsOf(localColumns, target?.columns ?? relation.on.targetFields);
  return foreignKeysOf(contract, modelStorage).some((foreignKey) => {
    if (!samePairs(joined, pairsOf(foreignKey.source.columns, foreignKey.target.columns))) {
      return false;
    }
    return target === undefined
      ? foreignKey.target.spaceId === space && foreignKey.target.namespaceId === namespace
      : foreignKey.target.spaceId === undefined &&
          target.tables.some(
            ({ namespaceId, table }) =>
              foreignKey.target.namespaceId === namespaceId &&
              foreignKey.target.tableName === table,
          );
  });
}

/** Whether a relation that may have no related row joins only on required columns. A foreign key would guarantee the row, so this is allowed only without one. */
export function isOptionalOverRequiredColumns(
  contract: Contract<SqlStorage>,
  modelStorage: SqlTableOrViewModelStorage,
  relation: ContractRelation,
): relation is ContractToOneRelation {
  return (
    'on' in relation &&
    relation.cardinality === 'N:1' &&
    relation.nullable === true &&
    localColumnsOf(contract, modelStorage, relation).every((column) => !column.nullable)
  );
}
