import type { ReferentialAction } from '@internal/sql-contract/types';
import { defaultForeignKeyName } from '../default-constraint-names';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import {
  AddForeignKeyCall,
  DeleteEveryRowCall,
  DeleteRowsCall,
  DropConstraintCall,
  DropTableCall,
  type PostgresOpFactoryCall,
} from './op-factory-call';

/** A foreign key in place when a delete of rows runs, by the table it is on. */
export interface ReferenceAtDelete {
  readonly table: string;
  readonly onDelete: ReferentialAction | undefined;
}

interface ForeignKeysBeforePurges {
  /** The foreign key drops to run before the purges. */
  readonly drops: readonly DropConstraintCall[];
  /** `structural` without the drops moved into `drops`. */
  readonly structural: readonly PostgresOpFactoryCall[];
  /** For each purge and each delete of some rows in `structural`, the foreign keys into its table that are in place when it runs, so it acts through their ON DELETE. */
  readonly referencesAtDeletes: ReadonlyMap<PostgresOpFactoryCall, readonly ReferenceAtDelete[]>;
}

interface TableCoordinate {
  readonly schemaName: string;
  readonly tableName: string;
}

/**
 * The foreign keys the plan removes that a purge's delete would act through, dropped before the
 * purges, so that the delete neither fails on them nor cascades through them. The purges run before
 * every structural call, so the walk starts at each purged table and goes on through each key whose
 * ON DELETE cascades to the table it is on, a table the plan drops included. A removed key it
 * reaches stops it there: a drop that `structural` holds and does not add again is moved, and a key
 * into the purged table itself of a table that `structural` drops gets a drop of its own. A key the
 * destination keeps stays in place, so its ON DELETE acts on the delete, and `referencesAtDeletes`
 * lists it, with the keys a cascade reaches from it, leaving out the tables the plan drops, which
 * the walk passes through without naming. For a delete of some rows (`DeleteRowsCall`) in
 * `structural`, no key moves; `referencesAtDeletes` lists the keys in place when it runs, its
 * table's own among them, and those a cascade reaches, other than those of a table the plan empties
 * or drops, whose rows go anyway. Schema names go through `ddlSchemaOf`, as calls name the unbound
 * namespace by its id.
 */
export function foreignKeysBeforePurges(input: {
  readonly purges: readonly PostgresOpFactoryCall[];
  readonly structural: readonly PostgresOpFactoryCall[];
  readonly schema: PostgresDatabaseSchemaNode;
  readonly ddlSchemaOf: (schemaName: string) => string;
}): ForeignKeysBeforePurges {
  const { structural, schema, ddlSchemaOf } = input;
  const purges = input.purges.filter((call) => call instanceof DeleteEveryRowCall);
  const isTable = (call: TableCoordinate, schemaName: string, table: string) =>
    ddlSchemaOf(call.schemaName) === ddlSchemaOf(schemaName) && call.tableName === table;
  const keys = Object.values(schema.namespaces).flatMap((namespace) =>
    Object.entries(namespace.tables).flatMap(([table, node]) =>
      node.foreignKeys.map((foreignKey) => {
        const schemaName = namespace.schemaName;
        const referencedSchema = foreignKey.resolvedReferencedNamespace ?? schemaName;
        const name = foreignKey.name ?? defaultForeignKeyName(table, foreignKey.columns);
        return {
          schemaName,
          table,
          name,
          onDelete: foreignKey.onDelete,
          selfReference: referencedSchema === schemaName && foreignKey.referencedTable === table,
          references: (call: TableCoordinate) =>
            ddlSchemaOf(call.schemaName) === referencedSchema &&
            call.tableName === foreignKey.referencedTable,
          drop: structural.find(
            (call): call is DropConstraintCall =>
              call instanceof DropConstraintCall &&
              call.constraintName === name &&
              isTable(call, schemaName, table),
          ),
          add: structural.find(
            (call): call is AddForeignKeyCall =>
              call instanceof AddForeignKeyCall &&
              call.fk.name === name &&
              isTable(call, schemaName, table),
          ),
          tableDrop: structural.find(
            (call): call is DropTableCall =>
              call instanceof DropTableCall && isTable(call, schemaName, table),
          ),
        };
      }),
    ),
  );
  type Key = (typeof keys)[number];
  const moved = new Set<PostgresOpFactoryCall>();
  const added: DropConstraintCall[] = [];
  const droppedFirst = new Set<Key>();
  const purgedTable = (schemaName: string, table: string) =>
    purges.some((purge) => isTable(purge, schemaName, table));
  for (const purge of purges) {
    const reached = new Set([JSON.stringify([ddlSchemaOf(purge.schemaName), purge.tableName])]);
    const tables: TableCoordinate[] = [purge];
    for (let table = tables.shift(); table !== undefined; table = tables.shift()) {
      const fromPurge = table === purge;
      for (const key of keys) {
        if (key.selfReference || !key.references(table) || droppedFirst.has(key)) continue;
        if (key.drop !== undefined && key.add === undefined) {
          moved.add(key.drop);
          droppedFirst.add(key);
        } else if (fromPurge && key.drop === undefined && key.tableDrop !== undefined) {
          added.push(
            new DropConstraintCall(key.tableDrop.schemaName, key.table, key.name, 'foreignKey'),
          );
          droppedFirst.add(key);
        } else if (key.onDelete === 'cascade' && !purgedTable(key.schemaName, key.table)) {
          const coordinate = JSON.stringify([ddlSchemaOf(key.schemaName), key.table]);
          if (reached.has(coordinate)) continue;
          reached.add(coordinate);
          tables.push({ schemaName: key.schemaName, tableName: key.table });
        }
      }
    }
  }
  const ordered = structural.filter((call) => !moved.has(call));
  const runsBefore = (call: PostgresOpFactoryCall | undefined, deletion: PostgresOpFactoryCall) =>
    call !== undefined && ordered.indexOf(call) < ordered.indexOf(deletion);
  const inPlaceAt = (key: Key, deletion: PostgresOpFactoryCall) =>
    !droppedFirst.has(key) && !(runsBefore(key.drop, deletion) && !runsBefore(key.add, deletion));
  const purged = (key: Key) => purgedTable(key.schemaName, key.table);
  const rowsGoAnyway = (key: Key) => key.tableDrop !== undefined || purged(key);
  const referencesAtDeletes = new Map<PostgresOpFactoryCall, readonly ReferenceAtDelete[]>();
  for (const deletion of [...purges, ...ordered.filter((call) => call instanceof DeleteRowsCall)]) {
    if (!(deletion instanceof DeleteEveryRowCall || deletion instanceof DeleteRowsCall)) continue;
    const direct = keys.filter((key) =>
      deletion instanceof DeleteEveryRowCall
        ? !key.selfReference && key.references(deletion) && inPlaceAt(key, deletion)
        : key.references(deletion) && !rowsGoAnyway(key) && inPlaceAt(key, deletion),
    );
    referencesAtDeletes.set(
      deletion,
      cascadeClosure(direct, deletion, ddlSchemaOf, (table) =>
        keys.filter(
          (key) =>
            !key.selfReference &&
            key.references(table) &&
            !(deletion instanceof DeleteEveryRowCall ? purged(key) : rowsGoAnyway(key)) &&
            inPlaceAt(key, deletion),
        ),
      )
        .filter((key) => direct.includes(key) || !rowsGoAnyway(key))
        .map(({ table, onDelete }) => ({ table, onDelete })),
    );
  }
  return {
    drops: [...structural.filter((call): call is DropConstraintCall => moved.has(call)), ...added],
    structural: ordered,
    referencesAtDeletes,
  };
}

/**
 * `direct` and, for each key among them whose ON DELETE cascades, the keys into the table it is on,
 * as `into` gives them, and so on through each table a cascade reaches, each table once.
 */
function cascadeClosure<
  TKey extends {
    readonly schemaName: string;
    readonly table: string;
    readonly onDelete: ReferentialAction | undefined;
  },
>(
  direct: readonly TKey[],
  deleted: TableCoordinate,
  ddlSchemaOf: (schemaName: string) => string,
  into: (table: TableCoordinate) => readonly TKey[],
): readonly TKey[] {
  const reached = new Set([JSON.stringify([ddlSchemaOf(deleted.schemaName), deleted.tableName])]);
  const found: TKey[] = [];
  let next = direct;
  while (next.length > 0) {
    found.push(...next);
    next = next
      .filter(({ onDelete }) => onDelete === 'cascade')
      .flatMap(({ schemaName, table }) => {
        const key = JSON.stringify([ddlSchemaOf(schemaName), table]);
        if (reached.has(key)) return [];
        reached.add(key);
        return into({ schemaName, tableName: table });
      });
  }
  return found;
}
