import { contractError } from './contract-errors';
import type { SqlStorage } from './ir/sql-storage';
import type { StorageColumn } from './ir/storage-column';
import type { StorageTable } from './ir/storage-table';
import type { StorageView } from './ir/storage-view';
import type { SqlTableOrViewModelStorage, SqlViewModelStorage } from './types';

interface NamedColumns {
  readonly namespaceId: string;
  readonly name: string;
  readonly columns: Readonly<Record<string, StorageColumn>>;
}

/** A table or view, which is what a model can be read from. */
export type ModelSource =
  | (NamedColumns & { readonly entityKind: 'table'; readonly table: StorageTable })
  | (NamedColumns & { readonly entityKind: 'view'; readonly view: StorageView });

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

type Storage = Pick<SqlStorage, 'namespaces'>;

const tableSource = (namespaceId: string, name: string, table: StorageTable): ModelSource => ({
  entityKind: 'table',
  namespaceId,
  name,
  columns: table.columns,
  table,
});

const viewSource = (namespaceId: string, name: string, view: StorageView): ModelSource => ({
  entityKind: 'view',
  namespaceId,
  name,
  columns: view.columns,
  view,
});

/** Everything a model can be read from: each table and view of the storage. */
export function modelSources(storage: Storage): readonly ModelSource[] {
  return Object.entries(storage.namespaces).flatMap(([namespaceId, { entries }]) => [
    ...Object.entries(entries.table ?? {}).map(([name, table]) =>
      tableSource(namespaceId, name, table),
    ),
    ...Object.entries(entries.view ?? {}).map(([name, view]) =>
      viewSource(namespaceId, name, view),
    ),
  ]);
}

/** The table or view of the namespace with this name. A table and a view of one namespace never share a name. */
export function modelSourceNamed(
  storage: Storage,
  namespaceId: string,
  name: string,
): ModelSource | undefined {
  const entries = ownEntry(storage.namespaces, namespaceId)?.entries;
  const table = ownEntry(entries?.table, name);
  if (table !== undefined) return tableSource(namespaceId, name, table);
  const view = ownEntry(entries?.view, name);
  return view === undefined ? undefined : viewSource(namespaceId, name, view);
}

/** The one table or view with this name in any namespace. Throws `CONTRACT.TABLE_AMBIGUOUS` when several namespaces have one. */
export function onlyModelSourceNamed(storage: Storage, name: string): ModelSource | undefined {
  const [source, ...others] = Object.keys(storage.namespaces).flatMap(
    (namespaceId) => modelSourceNamed(storage, namespaceId, name) ?? [],
  );
  if (source === undefined || others.length === 0) return source;
  const candidates = [source, ...others].map(({ namespaceId }) => namespaceId).sort();
  throw contractError(
    'CONTRACT.TABLE_AMBIGUOUS',
    `Storage table or view "${name}" is ambiguous across namespaces [${candidates.join(', ')}]; qualify it with a namespace coordinate.`,
    { meta: { tableName: name, candidates } },
  );
}

/** The table or view `modelStorage` names, or `undefined` when the storage does not declare it. */
export function modelSourceOf(
  storage: Storage,
  modelStorage: SqlTableOrViewModelStorage,
): ModelSource | undefined {
  const { entityKind, name } = modelSourceName(modelStorage);
  const source = modelSourceNamed(storage, modelStorage.namespaceId, name);
  return source?.entityKind === entityKind ? source : undefined;
}
