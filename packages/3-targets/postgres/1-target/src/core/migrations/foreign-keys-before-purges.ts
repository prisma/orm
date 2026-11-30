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
 * The foreign keys into a table whose rows `purges` delete that the plan removes, dropped before
 * the purges, so that the delete neither fails on them nor cascades through them: a drop that
 * `structural` holds and does not add again is moved, and a foreign key of a table that
 * `structural` drops gets a drop of its own. A foreign key the destination keeps stays in place, so
 * its ON DELETE acts on the delete, and `referencesAtDeletes` lists it. For a delete of some rows
 * (`DeleteRowsCall`) in `structural`, no key moves; `referencesAtDeletes` lists the keys in place
 * when it runs, its table's own among them, other than those of a table the plan empties or drops,
 * whose rows go anyway. Schema names go through `ddlSchemaOf`, as calls name the unbound namespace
 * by its id.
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
          addedAgain: structural.some(
            (call) =>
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
  const moved = new Set<PostgresOpFactoryCall>();
  const added: DropConstraintCall[] = [];
  const referencesAtDeletes = new Map<PostgresOpFactoryCall, ReferenceAtDelete[]>();
  for (const purge of purges) {
    const inPlace: ReferenceAtDelete[] = [];
    for (const key of keys) {
      if (key.selfReference || !key.references(purge)) continue;
      if (key.drop !== undefined && !key.addedAgain) {
        moved.add(key.drop);
      } else if (key.drop === undefined && key.tableDrop !== undefined) {
        added.push(
          new DropConstraintCall(key.tableDrop.schemaName, key.table, key.name, 'foreignKey'),
        );
      } else {
        inPlace.push({ table: key.table, onDelete: key.onDelete });
      }
    }
    referencesAtDeletes.set(purge, inPlace);
  }
  const ordered = structural.filter((call) => !moved.has(call));
  const runsBefore = (call: PostgresOpFactoryCall | undefined, deletion: PostgresOpFactoryCall) =>
    call !== undefined && (moved.has(call) || ordered.indexOf(call) < ordered.indexOf(deletion));
  for (const deletion of ordered) {
    if (!(deletion instanceof DeleteRowsCall)) continue;
    referencesAtDeletes.set(
      deletion,
      keys
        .filter(
          (key) =>
            key.references(deletion) &&
            key.tableDrop === undefined &&
            !purges.some((purge) => isTable(purge, key.schemaName, key.table)) &&
            !(runsBefore(key.drop, deletion) && !key.addedAgain),
        )
        .map(({ table, onDelete }) => ({ table, onDelete })),
    );
  }
  return {
    drops: [...structural.filter((call): call is DropConstraintCall => moved.has(call)), ...added],
    structural: ordered,
    referencesAtDeletes,
  };
}
