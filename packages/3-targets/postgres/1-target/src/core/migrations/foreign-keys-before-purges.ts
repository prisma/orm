import type { ReferentialAction } from '@internal/sql-contract/types';
import { defaultForeignKeyName } from '../default-constraint-names';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import {
  AddForeignKeyCall,
  DeleteEveryRowCall,
  DropConstraintCall,
  DropTableCall,
  type PostgresOpFactoryCall,
} from './op-factory-call';

/** A foreign key in place when a purge deletes the rows it references, by the table it is on. */
export interface ReferenceAtPurge {
  readonly table: string;
  readonly onDelete: ReferentialAction | undefined;
}

interface ForeignKeysBeforePurges {
  /** The foreign key drops to run before the purges. */
  readonly drops: readonly DropConstraintCall[];
  /** `structural` without the drops moved into `drops`. */
  readonly structural: readonly PostgresOpFactoryCall[];
  /** For each purge, the foreign keys of other tables into its table that stay in place, so its delete acts through their ON DELETE. */
  readonly referencesAtPurges: ReadonlyMap<PostgresOpFactoryCall, readonly ReferenceAtPurge[]>;
}

/**
 * The foreign keys into a table whose rows `purges` delete that the plan removes, dropped before
 * the purges, so that the delete neither fails on them nor cascades through them: a drop that
 * `structural` holds and does not add again is moved, and a foreign key of a table that
 * `structural` drops gets a drop of its own. A foreign key the destination keeps stays in place, so
 * its ON DELETE acts on the delete, and `referencesAtPurges` lists it. Schema names go through `ddlSchemaOf`, as calls name the
 * unbound namespace by its id.
 */
export function foreignKeysBeforePurges(input: {
  readonly purges: readonly PostgresOpFactoryCall[];
  readonly structural: readonly PostgresOpFactoryCall[];
  readonly schema: PostgresDatabaseSchemaNode;
  readonly ddlSchemaOf: (schemaName: string) => string;
}): ForeignKeysBeforePurges {
  const { structural, schema, ddlSchemaOf } = input;
  const purges = input.purges.filter((call) => call instanceof DeleteEveryRowCall);
  const purgeOf = (schemaName: string, table: string) =>
    purges.find((call) => ddlSchemaOf(call.schemaName) === schemaName && call.tableName === table);
  const sameTable = (
    call: { readonly schemaName: string; readonly tableName: string },
    schemaName: string,
    table: string,
  ) => ddlSchemaOf(call.schemaName) === ddlSchemaOf(schemaName) && call.tableName === table;
  const moved = new Set<PostgresOpFactoryCall>();
  const added: DropConstraintCall[] = [];
  const referencesAtPurges = new Map<PostgresOpFactoryCall, ReferenceAtPurge[]>(
    purges.map((purge) => [purge, []]),
  );
  for (const namespace of Object.values(schema.namespaces)) {
    for (const [table, node] of Object.entries(namespace.tables)) {
      for (const foreignKey of node.foreignKeys) {
        const referencedNamespace = foreignKey.resolvedReferencedNamespace ?? namespace.schemaName;
        const selfReference =
          referencedNamespace === namespace.schemaName && foreignKey.referencedTable === table;
        const purge = purgeOf(referencedNamespace, foreignKey.referencedTable);
        if (selfReference || purge === undefined) continue;
        const name = foreignKey.name ?? defaultForeignKeyName(table, foreignKey.columns);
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
        } else if (drop === undefined && tableDrop !== undefined) {
          added.push(new DropConstraintCall(tableDrop.schemaName, table, name, 'foreignKey'));
        } else {
          referencesAtPurges.get(purge)?.push({ table, onDelete: foreignKey.onDelete });
        }
      }
    }
  }
  return {
    drops: [...structural.filter((call): call is DropConstraintCall => moved.has(call)), ...added],
    structural: structural.filter((call) => !moved.has(call)),
    referencesAtPurges,
  };
}
