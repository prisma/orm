import type { Contract } from '@internal/contract/types';
import {
  type ModelSource,
  modelSourceName,
  modelSourceNamed,
} from '@internal/sql-contract/family-wiring';
import type {
  SqlStorage,
  SqlTableOrViewModelStorage,
  StorageTable,
} from '@internal/sql-contract/types';
import { TableSource } from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { ormError } from './orm-errors';

function unknownTable(namespaceId: string, tableName: string) {
  return ormError('ORM.TABLE_UNKNOWN', `Unknown table "${tableName}"`, {
    meta: { namespaceId, tableName },
  });
}

/** The table or view a query reads. */
export function sourceForContract(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  name: string,
): ModelSource {
  const source = modelSourceNamed(contract.storage, namespaceId, name);
  if (source === undefined) throw unknownTable(namespaceId, name);
  return source;
}

/** The table a write changes, or whose constraints and defaults decide what a write needs. A view is not one. */
export function storageTableForContract(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
): StorageTable {
  const source = sourceForContract(contract, namespaceId, tableName);
  if (source.entityKind !== 'table') throw unknownTable(namespaceId, tableName);
  return source.table;
}

export function domainModelNamesInNamespace(
  contract: Contract<SqlStorage>,
  namespaceId: string,
): string[] {
  const namespace = contract.domain.namespaces[namespaceId];
  return namespace ? Object.keys(namespace.models) : [];
}

/** The kind and name of what a model is read from, or `undefined` when the namespace has no such model or its storage names neither a table nor a view. */
export function modelSourceNameInNamespace(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): Pick<ModelSource, 'entityKind' | 'name'> | undefined {
  const storage = contract.domain.namespaces[namespaceId]?.models[modelName]?.storage;
  if (storage === undefined) return undefined;
  const source = modelSourceName(
    blindCast<SqlTableOrViewModelStorage, 'the storage of a SQL model names a table or a view'>(
      storage,
    ),
  );
  return typeof source.name === 'string' ? source : undefined;
}

export function tableSourceForContract(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
  alias?: string,
): TableSource {
  const source = sourceForContract(contract, namespaceId, tableName);
  const effectiveAlias = alias !== undefined && alias !== tableName ? alias : undefined;
  return TableSource.named(tableName, effectiveAlias, source.namespaceId);
}
