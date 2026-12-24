import { blindCast } from '@internal/utils/casts';
import type { SqlStorage } from './ir/sql-storage';
import type { StorageColumn } from './ir/storage-column';
import type { SqlTableOrViewModelStorage, SqlViewModelStorage } from './types';

/** The table or view a model is read from. */
export interface ModelSource {
  readonly entityKind: 'table' | 'view';
  readonly name: string;
  readonly columns: Readonly<Record<string, StorageColumn>>;
}

export function isSqlViewModelStorage(
  storage: SqlTableOrViewModelStorage,
): storage is SqlViewModelStorage {
  return 'view' in storage;
}

/** The kind and name of the entity a model's storage names. */
export function modelSourceName(
  storage: SqlTableOrViewModelStorage,
): Pick<ModelSource, 'entityKind' | 'name'> {
  return isSqlViewModelStorage(storage)
    ? { entityKind: 'view', name: storage.view }
    : { entityKind: 'table', name: storage.table };
}

function ownEntry<Entry>(
  entries: Readonly<Record<string, Entry>> | undefined,
  name: string,
): Entry | undefined {
  return entries !== undefined && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

/** The table or view `modelStorage` names, or `undefined` when the storage does not declare it. */
export function modelSourceOf(
  storage: Pick<SqlStorage, 'namespaces'>,
  modelStorage: SqlTableOrViewModelStorage,
): ModelSource | undefined {
  const { entityKind, name } = modelSourceName(modelStorage);
  const namespace = ownEntry(storage.namespaces, modelStorage.namespaceId);
  const entry = blindCast<
    { readonly columns: Readonly<Record<string, StorageColumn>> } | undefined,
    'the table and view slots of structurally validated SQL storage both hold entries with columns'
  >(ownEntry(namespace?.entries[entityKind], name));
  return entry === undefined ? undefined : { entityKind, name, columns: entry.columns };
}
