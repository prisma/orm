import { type Contract, governingControlPolicy } from '@internal/contract/types';
import type { SqlStorage, StorageView } from '@internal/sql-contract/types';
import { ownEntry } from '../own-entry';
import { sqlNameOf } from './bound-schema';
import {
  emissionSchemaForNamespace,
  resolveDdlSchemaForNamespaceStorage,
} from './resolve-ddl-schema';

/** The entries of every namespace of a contract that stands for a schema, by namespace id. Two can stand for `public`: `public` and the unbound one. */
export function entriesInSchema(contract: Contract<SqlStorage> | null, ddlSchemaName: string) {
  if (contract === null) return [];
  const { storage } = contract;
  return Object.entries(storage.namespaces)
    .filter(([id]) => resolveDdlSchemaForNamespaceStorage(storage, id) === ddlSchemaName)
    .map(([namespaceId, { entries }]) => ({ namespaceId, entries }));
}

/** A view a contract declares, with the names a plan and SQL use for it. */
export interface DeclaredView {
  readonly namespaceId: string;
  readonly name: string;
  readonly control: StorageView['control'];
  /** The schema name a planned call carries. */
  readonly schemaName: string;
  readonly sqlName: string;
}

/** The view a contract declares under a name in a live schema. */
export function declaredViewAt(
  contract: Contract<SqlStorage> | null,
  ddlSchemaName: string,
  name: string,
): DeclaredView | undefined {
  if (contract === null) return undefined;
  for (const { namespaceId, entries } of entriesInSchema(contract, ddlSchemaName)) {
    const view = ownEntry(entries.view, name);
    if (view === undefined) continue;
    const schemaName = emissionSchemaForNamespace(contract, namespaceId);
    return {
      namespaceId,
      name,
      control: view.control,
      schemaName,
      sqlName: sqlNameOf(schemaName, name),
    };
  }
  return undefined;
}

/** Whether a contract declares a table that Prisma manages under a name in a live schema. */
export function declaresManagedTableAt(
  contract: Contract<SqlStorage> | null,
  ddlSchemaName: string,
  name: string,
): boolean {
  return entriesInSchema(contract, ddlSchemaName).some(({ entries }) => {
    const table = ownEntry(entries.table, name);
    return (
      table !== undefined &&
      governingControlPolicy(
        { explicitNodeControlPolicy: table.control },
        contract?.defaultControlPolicy,
      ) === 'managed'
    );
  });
}

/** Whether a contract declares a table under a name in a live schema. */
export function declaresTableAt(
  contract: Contract<SqlStorage> | null,
  ddlSchemaName: string,
  name: string,
): boolean {
  return entriesInSchema(contract, ddlSchemaName).some(
    ({ entries }) => ownEntry(entries.table, name) !== undefined,
  );
}

/** Whether a contract declares a view in a live schema. */
export function declaresViewIn(contract: Contract<SqlStorage>, ddlSchemaName: string): boolean {
  return entriesInSchema(contract, ddlSchemaName).some(
    ({ entries }) => Object.keys(entries.view ?? {}).length > 0,
  );
}
