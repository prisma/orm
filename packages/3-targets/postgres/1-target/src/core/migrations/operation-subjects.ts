import type { Contract } from '@internal/contract/types';
import {
  type CallSubjects,
  type FieldEventCall,
  fieldEventStorage,
  modelTable,
  type StoredValueSubject,
  type SubjectStorage,
  storageNameOfOperation,
  UnfilledValue,
  unknownCallNames,
} from '@internal/family-sql/control';
import type {
  MigrationDataLossKind,
  ModelCoordinate,
  OpFactoryCall,
  ValueObjectFieldCoordinate,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { ReferentialAction, SqlStorage } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { DEFAULT_NAMESPACE_ID } from '../namespace-ids';
import { accessChangesOfIdentities } from './access-changes';
import { resolveNamespaceIdForDdlSchema } from './control-policy';
import type { ReferenceDroppedFirst } from './foreign-keys-before-purges';
import {
  AddColumnWithTemporaryDefaultCall,
  AlterColumnTypeCall,
  DeleteEveryRowCall,
  DeleteRowsCall,
  DropColumnCall,
  DropTableCall,
  FillStoredKeyCall,
  isPostgresOpFactoryCall,
  RawSqlCall,
  RemoveStoredKeyCall,
  RemoveStoredValueCall,
} from './op-factory-call';

interface Locator {
  /** The contract that names the namespaces: the origin contract when the plan has one. */
  readonly contract: Contract<SqlStorage>;
  /** The codec hooks' calls, each with the column of the field event it was returned for. */
  readonly fieldEvents: ReadonlyMap<OpFactoryCall, FieldEventCall>;
  /** The stored value removals the planner made for enum values, each with its enum value. */
  readonly storedValues?: ReadonlyMap<OpFactoryCall, StoredValueSubject>;
  /** The key removals and fills the planner made for value object fields, each with its value object field. */
  readonly storedKeys?: ReadonlyMap<OpFactoryCall, ValueObjectFieldCoordinate>;
  /** The row deletions the planner made for removed variants and for removed models whose table a new model keeps, each with the model whose rows it deletes, as the origin names it. */
  readonly rowDeletions?: ReadonlyMap<OpFactoryCall, ModelCoordinate>;
  /** The foreign keys the plan drops before it deletes the rows they reference, so the delete does not act through them. */
  readonly referencesDroppedFirst?: readonly ReferenceDroppedFirst[];
}

interface ReferencingTable {
  readonly table: string;
  readonly onDelete: ReferentialAction | undefined;
}

/**
 * The tables of the locator's contract whose foreign keys reference `table`, other than a table
 * every row of which goes: `table` when `everyRow` says the delete takes all its rows, and the
 * table of `model` when it is another table, whose rows go with the deleted ones. A delete of some
 * rows of `table` acts on the rows it keeps through the table's own foreign keys.
 */
function referencingTables(
  locator: Locator,
  namespaceId: string,
  table: string,
  model: ModelCoordinate | undefined,
  everyRow: boolean,
): readonly ReferencingTable[] {
  const own = model === undefined ? undefined : modelTable(locator.contract, model);
  const isTable = (ownNamespace: string, name: string) =>
    ownNamespace === namespaceId && name === table;
  return Object.entries(locator.contract.storage.namespaces).flatMap(([ownNamespace, namespace]) =>
    Object.entries(namespace.entries.table ?? {}).flatMap(([name, candidate]) => {
      if (
        (everyRow && isTable(ownNamespace, name)) ||
        (own !== undefined &&
          own.namespaceId === ownNamespace &&
          own.table === name &&
          !isTable(ownNamespace, name))
      ) {
        return [];
      }
      const droppedFirst = (columns: readonly string[]) =>
        (locator.referencesDroppedFirst ?? []).some(
          (dropped) =>
            storageNamespaceId(locator, dropped.schemaName) === ownNamespace &&
            dropped.table === name &&
            dropped.columns.join() === columns.join(),
        );
      return candidate.foreignKeys
        .filter(
          ({ source, target }) =>
            target.namespaceId === namespaceId &&
            target.tableName === table &&
            !droppedFirst(source.columns),
        )
        .map(({ onDelete }) => ({ table: name, onDelete }));
    }),
  );
}

function quotedTables(tables: readonly ReferencingTable[]): string {
  const names = [...new Set(tables.map(({ table }) => `"${table}"`))];
  return names.length === 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * What deleting rows does to the rows of other tables that reference them, which a Postgres
 * `DELETE` acts on through each foreign key's `ON DELETE`: none when no other table references them.
 * True of any delete of the rows, by a plan or by hand.
 */
function referencedRowsAdvice(tables: readonly ReferencingTable[]): string | undefined {
  const withAction = (actions: readonly (ReferentialAction | undefined)[]) =>
    tables.filter(({ onDelete }) => actions.includes(onDelete));
  const cascade = withAction(['cascade']);
  const setNull = withAction(['setNull']);
  const setDefault = withAction(['setDefault']);
  const blocking = withAction(['noAction', 'restrict', undefined]);
  const effects = [
    ...(cascade.length === 0
      ? []
      : [`deletes the rows of ${quotedTables(cascade)} that reference them`]),
    ...(setNull.length === 0
      ? []
      : [`sets the reference to NULL in the rows of ${quotedTables(setNull)} that reference them`]),
    ...(setDefault.length === 0
      ? []
      : [
          `sets the reference to its default in the rows of ${quotedTables(setDefault)} that reference them`,
        ]),
    ...(blocking.length === 0
      ? []
      : [`fails the delete if a row of ${quotedTables(blocking)} references them`]),
  ];
  if (effects.length === 0) return undefined;
  const listed =
    effects.length === 1 ? effects[0] : `${effects.slice(0, -1).join(', ')} and ${effects.at(-1)}`;
  return `Deleting these rows also ${listed}, as the foreign keys' ON DELETE says. To keep those rows, first change their references so that they no longer point at these rows.`;
}

/**
 * The namespace a schema stands for in the locator's contract, or, for a schema that contract does
 * not declare, such as the new name of a renamed namespace, the schema's own name: a named Postgres
 * namespace's schema is its id.
 */
function storageNamespaceId(locator: Locator, schemaName: string): string {
  if (schemaName === UNBOUND_NAMESPACE_ID) return UNBOUND_NAMESPACE_ID;
  const namespaceId = resolveNamespaceIdForDdlSchema(locator.contract, schemaName);
  return namespaceId === UNBOUND_NAMESPACE_ID && schemaName !== DEFAULT_NAMESPACE_ID
    ? schemaName
    : namespaceId;
}

function qualified(schemaName: string, name: string): string {
  return schemaName === UNBOUND_NAMESPACE_ID ? name : `${schemaName}.${name}`;
}

function target(
  locator: Locator,
  schemaName: string,
  table: string,
  column: string | undefined,
): SubjectStorage {
  return {
    storageName: qualified(schemaName, column === undefined ? table : `${table}.${column}`),
    table: { namespaceId: storageNamespaceId(locator, schemaName), table, column },
  };
}

function rawSqlTarget(locator: Locator, call: RawSqlCall): SubjectStorage {
  const details = call.op.target.details;
  if (details === undefined) return { storageName: call.op.id, table: undefined };
  if (details.schema === undefined) {
    return { storageName: storageNameOfOperation(call.op), table: undefined };
  }
  if (details.objectType === 'table')
    return target(locator, details.schema, details.name, undefined);
  if (details.objectType === 'column' && details.table !== undefined) {
    return target(locator, details.schema, details.table, details.name);
  }
  return { storageName: storageNameOfOperation(call.op), table: undefined };
}

function knownTarget(
  locator: Locator,
  call: OpFactoryCall,
): (SubjectStorage & { readonly keepDataAdvice?: string }) | undefined {
  if (call instanceof DropTableCall) {
    return target(locator, call.schemaName, call.tableName, undefined);
  }
  if (call instanceof DeleteRowsCall || call instanceof DeleteEveryRowCall) {
    const deleted = target(locator, call.schemaName, call.tableName, undefined);
    const model = locator.rowDeletions?.get(call);
    return {
      ...deleted,
      ...ifDefined('model', model),
      ...ifDefined(
        'keepDataAdvice',
        referencedRowsAdvice(
          referencingTables(
            locator,
            storageNamespaceId(locator, call.schemaName),
            call.tableName,
            model,
            call instanceof DeleteEveryRowCall,
          ),
        ),
      ),
    };
  }
  if (call instanceof DropColumnCall || call instanceof AlterColumnTypeCall) {
    return target(locator, call.schemaName, call.tableName, call.columnName);
  }
  if (call instanceof RemoveStoredKeyCall) {
    return {
      ...target(locator, call.schemaName, call.tableName, call.columnName),
      ...ifDefined('valueObjectField', locator.storedKeys?.get(call)),
    };
  }
  if (call instanceof RemoveStoredValueCall) {
    const enumValue = locator.storedValues?.get(call)?.enumValue;
    return {
      ...target(locator, call.schemaName, call.tableName, call.columnName),
      ...ifDefined('enumValue', enumValue),
    };
  }
  if (call instanceof RawSqlCall) return rawSqlTarget(locator, call);
  const fieldEvent = locator.fieldEvents.get(call);
  return fieldEvent === undefined ? undefined : fieldEventStorage(fieldEvent);
}

/** The temporary values a call writes: a new required column's, or a planner-written fill's of a value object field. */
function temporaryValuesOf(locator: Locator, call: OpFactoryCall): CallSubjects['temporaryValues'] {
  if (call instanceof AddColumnWithTemporaryDefaultCall) {
    return [{ table: call.tableName, column: call.columnName, value: call.temporaryDefault }];
  }
  const valueObjectField = locator.storedKeys?.get(call);
  if (
    !(call instanceof FillStoredKeyCall) ||
    call.value instanceof UnfilledValue ||
    valueObjectField === undefined
  ) {
    return [];
  }
  return [
    {
      table: call.tableName,
      column: call.columnName,
      value: JSON.stringify(call.value),
      valueObjectField,
    },
  ];
}

function operationCountOf(call: OpFactoryCall): number {
  return 'companions' in call && Array.isArray(call.companions) ? 1 + call.companions.length : 1;
}

/** What each call of a Postgres plan loses, and whose access it changes. */
export function postgresCallSubjects(
  calls: readonly OpFactoryCall[],
  locator: Locator,
): readonly CallSubjects[] {
  const accessChanges = new Map(
    accessChangesOfIdentities(
      calls.map((call) => (isPostgresOpFactoryCall(call) ? call.rlsIdentity() : undefined)),
    ).map((change) => [change.index, change]),
  );
  const destructive = calls.filter((call) => call.operationClass === 'destructive');
  const known = new Map(destructive.map((call) => [call, knownTarget(locator, call)]));
  const unknownNames = unknownCallNames(
    destructive.filter((call) => known.get(call) === undefined),
  );
  return calls.map((call, callIndex) => {
    const accessChange = accessChanges.get(callIndex);
    const lossTarget = known.get(call);
    const unknownName = unknownNames.get(call);
    const loss: MigrationDataLossKind = call instanceof AlterColumnTypeCall ? 'typeChange' : 'drop';
    return {
      operationCount: operationCountOf(call),
      label: call.label,
      dataLoss:
        lossTarget !== undefined
          ? [{ ...lossTarget, loss }]
          : unknownName !== undefined
            ? [{ storageName: unknownName, table: undefined, loss }]
            : [],
      accessChanges:
        accessChange === undefined
          ? []
          : [
              {
                ...target(locator, accessChange.schema, accessChange.table, undefined),
                widens: accessChange.widens,
              },
            ],
      temporaryValues: temporaryValuesOf(locator, call),
    };
  });
}
