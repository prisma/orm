import type { SqlPlannerConflict } from '@internal/family-sql/control';
import { indexColumnName } from '@internal/sql-schema-ir/naming';
import { defaultUniqueName } from '../default-constraint-names';
import { DEFAULT_NAMESPACE_ID } from '../namespace-ids';
import { ownEntry } from '../own-entry';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { PostgresTableSchemaNode } from '../schema-ir/postgres-table-schema-node';
import { boundSchema } from './bound-schema';
import { primaryKeyName, relationNames } from './dropped-relation-names';
import {
  AlterColumnTypeCall,
  CreateTableCall,
  DataTransformCall,
  DropColumnCall,
  DropConstraintCall,
  DropExtensionCall,
  DropIndexCall,
  DropNativeEnumTypeCall,
  DropTableCall,
  type PostgresOpFactoryCall,
} from './op-factory-call';

export type DataDropCall = DropColumnCall | DropTableCall;

export interface DropOrder {
  /** Whether column and table drops, and the type and schema drops that follow them, come after the backfill. */
  readonly afterBackfill: boolean;
  readonly notices: readonly SqlPlannerConflict[];
}

interface DropOrderInput {
  /** Every call of the plan, in any order. */
  readonly calls: readonly PostgresOpFactoryCall[];
  readonly startTree: PostgresDatabaseSchemaNode;
  readonly endTree: PostgresDatabaseSchemaNode;
  /** The name calls use for a schema of the trees. */
  readonly callSchemaName: (ddlSchemaName: string) => string;
}

type TableLookup = (schemaName: string, tableName: string) => PostgresTableSchemaNode | undefined;

export function isDataDrop(call: PostgresOpFactoryCall): call is DataDropCall {
  return call instanceof DropColumnCall || call instanceof DropTableCall;
}

/**
 * Decides whether a plan drops columns and tables after its backfill. It does when the plan has a `--backfill` whose query the user writes, unless another step needs one of them gone first: then the whole plan keeps the usual order, and the notice says the backfill cannot read what is dropped. A backfill of a variant's or a value object's field takes one constant, so it moves nothing.
 */
export function dropOrder(input: DropOrderInput): DropOrder {
  const drops = input.calls.filter(isDataDrop);
  if (drops.length === 0 || !input.calls.some((call) => call instanceof DataTransformCall)) {
    return { afterBackfill: false, notices: [] };
  }
  const reason = whyDropsGoFirst(input);
  return reason === undefined
    ? { afterBackfill: true, notices: [dropAfterBackfill(drops)] }
    : { afterBackfill: false, notices: [dropBeforeBackfill(drops, reason)] };
}

function whyDropsGoFirst(input: DropOrderInput): string | undefined {
  return droppedExtension(input) ?? freedNameTaken(input) ?? blockingForeignKey(input);
}

/** An extension owns types and tables the planner does not know, whose names a new table may take. */
function droppedExtension({ calls }: DropOrderInput): string | undefined {
  const dropped = calls.find((call) => call instanceof DropExtensionCall);
  return dropped === undefined
    ? undefined
    : `The drops come first because the plan also drops extension "${dropped.extensionName}", which may free names that later steps use.`;
}

function freedNameTaken(input: DropOrderInput): string | undefined {
  const startTable = tableLookup(input.startTree, input.callSchemaName);
  const endTable = tableLookup(input.endTree, input.callSchemaName);
  const freed = new Set(
    input.calls.flatMap((call) => {
      if (call instanceof DropNativeEnumTypeCall) return [nameKey(call.schemaName, call.typeName)];
      if (!(call instanceof DropTableCall)) return [];
      const table = startTable(call.schemaName, call.tableName);
      return (table === undefined ? [] : relationNames(table)).map((name) =>
        nameKey(call.schemaName, name),
      );
    }),
  );
  for (const call of input.calls) {
    if (!(call instanceof CreateTableCall)) continue;
    const table = endTable(call.schemaName, call.tableName);
    const taken = [call.tableName, table === undefined ? undefined : primaryKeyName(table)].find(
      (name) => name !== undefined && freed.has(nameKey(call.schemaName, name)),
    );
    if (taken !== undefined) {
      return `The drops come first because they free the name "${taken}", which new table ${tableText(call)} uses.`;
    }
  }
  return undefined;
}

/** A foreign key of a dropped table that blocks a step before the backfill's end: the drop of the unique constraint or index it references, or the `--convert` of a column it references. */
function blockingForeignKey(input: DropOrderInput): string | undefined {
  const { calls, callSchemaName } = input;
  const startTable = tableLookup(input.startTree, callSchemaName);
  const droppedKeys = new Set(
    calls.flatMap((call) => {
      if (call instanceof DropConstraintCall)
        return [nameKey(call.schemaName, call.constraintName)];
      return call instanceof DropIndexCall ? [nameKey(call.schemaName, call.indexName)] : [];
    }),
  );
  const converts = calls
    .filter((call) => call instanceof AlterColumnTypeCall)
    .filter(({ using }) => using?.kind === 'placeholder');
  for (const drop of calls) {
    if (!(drop instanceof DropTableCall)) continue;
    for (const foreignKey of startTable(drop.schemaName, drop.tableName)?.foreignKeys ?? []) {
      const {
        referencedColumns: columns,
        referencedTable,
        resolvedReferencedNamespace,
      } = foreignKey;
      const schemaName =
        resolvedReferencedNamespace === undefined
          ? drop.schemaName
          : callSchemaName(resolvedReferencedNamespace);
      const referenced = startTable(schemaName, referencedTable);
      const blocksDrop = (referenced === undefined ? [] : uniqueKeys(referenced)).some(
        (key) =>
          droppedKeys.has(nameKey(schemaName, key.name)) &&
          key.columns.length === columns.length &&
          key.columns.every((column) => columns.includes(column)),
      );
      const blocksConvert = converts.some(
        (call) =>
          call.schemaName === schemaName &&
          call.tableName === referencedTable &&
          columns.includes(call.columnName),
      );
      if (blocksDrop || blocksConvert) {
        return `The drops come first because table ${tableText(drop)} has a foreign key that blocks a change this plan makes to ${tableText({ schemaName, tableName: referencedTable })}.`;
      }
    }
  }
  return undefined;
}

function uniqueKeys(
  table: PostgresTableSchemaNode,
): readonly { readonly name: string; readonly columns: readonly string[] }[] {
  return [
    ...table.uniques.map(({ name, columns }) => ({
      name: name ?? defaultUniqueName(table.name, columns),
      columns,
    })),
    ...table.indexes
      .filter(({ unique }) => unique)
      .map(({ name, columns }) => ({ name, columns: (columns ?? []).map(indexColumnName) })),
  ];
}

function tableLookup(
  tree: PostgresDatabaseSchemaNode,
  callSchemaName: (ddlSchemaName: string) => string,
): TableLookup {
  const namespaces = Object.values(tree.namespaces);
  return (schemaName, tableName) =>
    ownEntry(
      namespaces.find((namespace) => callSchemaName(namespace.schemaName) === schemaName)?.tables,
      tableName,
    );
}

function nameKey(schemaName: string, name: string): string {
  return JSON.stringify([schemaName, name]);
}

function tableText(table: { readonly schemaName: string; readonly tableName: string }): string {
  const schema = boundSchema(table.schemaName);
  return schema === undefined || schema === DEFAULT_NAMESPACE_ID
    ? `"${table.tableName}"`
    : `"${schema}"."${table.tableName}"`;
}

function dropsText(drops: readonly DataDropCall[]): string {
  const names = drops.map((call) =>
    call instanceof DropColumnCall
      ? `column "${call.columnName}" of ${tableText(call)}`
      : `table ${tableText(call)}`,
  );
  return names.length === 1
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} or ${names.slice(-1).join('')}`;
}

function dropAfterBackfill(drops: readonly DataDropCall[]): SqlPlannerConflict {
  const them = drops.length === 1 ? 'it' : 'them';
  return {
    kind: 'MIGRATION.DROP_AFTER_BACKFILL',
    summary: `If the new values come from ${dropsText(drops)}, prefer two migrations: this plan drops ${them} right after the backfill.`,
    why: `A running version of the app may still use ${them}, and in this migration only raw SQL can read ${them}, because the query builder is built over the end contract. Keep ${them} in the contract while one migration adds and fills the new field, and remove ${them} in a later one. If the new values come from elsewhere, there is nothing to do.`,
  };
}

function dropBeforeBackfill(drops: readonly DataDropCall[], reason: string): SqlPlannerConflict {
  const them = drops.length === 1 ? 'it' : 'them';
  return {
    kind: 'MIGRATION.DROP_BEFORE_BACKFILL',
    summary: `If the new values come from ${dropsText(drops)}, use two migrations: this plan drops ${them} before the backfill, which cannot read ${them}.`,
    why: `${reason} Keep what the values come from in the contract while one migration adds and fills the new field, and make the other changes in a later one. If the new values come from elsewhere, there is nothing to do.`,
  };
}
