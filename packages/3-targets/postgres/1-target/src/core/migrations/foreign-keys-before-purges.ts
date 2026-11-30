import { defaultForeignKeyName } from '../default-constraint-names';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import {
  AddForeignKeyCall,
  DeleteEveryRowCall,
  DropConstraintCall,
  DropTableCall,
  type PostgresOpFactoryCall,
} from './op-factory-call';

/** A foreign key the plan drops before deleting the rows it references, by the table it is on. */
export interface ReferenceDroppedFirst {
  readonly schemaName: string;
  readonly table: string;
  readonly columns: readonly string[];
}

interface ForeignKeysBeforePurges {
  /** The foreign key drops to run before the purges. */
  readonly drops: readonly DropConstraintCall[];
  /** `structural` without the drops moved into `drops`. */
  readonly structural: readonly PostgresOpFactoryCall[];
  readonly references: readonly ReferenceDroppedFirst[];
}

/**
 * The foreign keys into a table whose rows `purges` delete that the plan removes, dropped before
 * the purges, so that the delete neither fails on them nor cascades through them: a drop that
 * `structural` holds and does not add again is moved, and a foreign key of a table that
 * `structural` drops gets a drop of its own. A foreign key the destination keeps stays in place, so
 * its ON DELETE acts on the delete. Schema names go through `ddlSchemaOf`, as calls name the
 * unbound namespace by its id.
 */
export function foreignKeysBeforePurges(input: {
  readonly purges: readonly PostgresOpFactoryCall[];
  readonly structural: readonly PostgresOpFactoryCall[];
  readonly schema: PostgresDatabaseSchemaNode;
  readonly ddlSchemaOf: (schemaName: string) => string;
}): ForeignKeysBeforePurges {
  const { structural, schema, ddlSchemaOf } = input;
  const purged = new Set(
    input.purges
      .filter((call) => call instanceof DeleteEveryRowCall)
      .map((call) => JSON.stringify([ddlSchemaOf(call.schemaName), call.tableName])),
  );
  const sameTable = (
    call: { readonly schemaName: string; readonly tableName: string },
    schemaName: string,
    table: string,
  ) => ddlSchemaOf(call.schemaName) === ddlSchemaOf(schemaName) && call.tableName === table;
  const moved = new Set<PostgresOpFactoryCall>();
  const added: DropConstraintCall[] = [];
  const references: ReferenceDroppedFirst[] = [];
  for (const namespace of Object.values(schema.namespaces)) {
    for (const [table, node] of Object.entries(namespace.tables)) {
      for (const foreignKey of node.foreignKeys) {
        const referenced = [
          foreignKey.resolvedReferencedNamespace ?? namespace.schemaName,
          foreignKey.referencedTable,
        ];
        const selfReference =
          referenced[0] === namespace.schemaName && foreignKey.referencedTable === table;
        if (selfReference || !purged.has(JSON.stringify(referenced))) continue;
        const name = foreignKey.name ?? defaultForeignKeyName(table, foreignKey.columns);
        const reference = { schemaName: namespace.schemaName, table, columns: foreignKey.columns };
        const drop = structural.find(
          (call) =>
            call instanceof DropConstraintCall &&
            call.constraintName === name &&
            sameTable(call, namespace.schemaName, table),
        );
        const addedAgain = structural.some(
          (call) =>
            call instanceof AddForeignKeyCall &&
            call.fk.name === name &&
            sameTable(call, namespace.schemaName, table),
        );
        const tableDrop = structural.find(
          (call): call is DropTableCall =>
            call instanceof DropTableCall && sameTable(call, namespace.schemaName, table),
        );
        if (drop !== undefined && !addedAgain) {
          moved.add(drop);
          references.push(reference);
        } else if (drop === undefined && tableDrop !== undefined) {
          added.push(new DropConstraintCall(tableDrop.schemaName, table, name, 'foreignKey'));
          references.push(reference);
        }
      }
    }
  }
  return {
    drops: [...structural.filter((call): call is DropConstraintCall => moved.has(call)), ...added],
    structural: structural.filter((call) => !moved.has(call)),
    references,
  };
}
