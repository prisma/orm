import type { SqlMigrationPlannerPlanOptions } from '@internal/family-sql/control';
import type { DiffableNode } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import {
  defaultForeignKeyName,
  defaultPrimaryKeyName,
  defaultUniqueName,
} from '../default-constraint-names';
import { ownEntry } from '../own-entry';
import { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { PostgresTableSchemaNode } from '../schema-ir/postgres-table-schema-node';
import { resolveNamespaceIdForDdlSchema } from './control-policy';
import { type PostgresOpFactoryCall, RenameConstraintCall } from './op-factory-call';
import { postgresContractToSchema } from './postgres-contract-to-schema';

export interface ConstraintNameRenameInput {
  readonly schemaName: string;
  /** The table's name in the start tree. */
  readonly from: string;
  /** The table's name in the end tree; the same as `from` unless the table is renamed. */
  readonly to: string;
  /** The table as the start tree describes it, from a contract or from the database. */
  readonly previous: PostgresTableSchemaNode;
  readonly next: PostgresTableSchemaNode;
  /** The start names of this table's constraints that the plan drops; a dropped constraint is never renamed. */
  readonly droppedConstraintNames: ReadonlySet<string>;
}

/** The constraint of `nextNodes` the diff pairs with `node` and finds unchanged. */
function unchangedIn<TNode extends DiffableNode>(
  node: TNode,
  nextNodes: readonly TNode[],
): TNode | undefined {
  return nextNodes.find((next) => next.id === node.id && next.isEqualTo(node));
}

/**
 * The renames of the primary key, unique constraints and foreign keys of one table that the end tree keeps otherwise unchanged but names differently. A constraint's name is its stated name, or the one the planner derives from its table; a start tree read from the database states every name. A constraint whose start and end names differ is renamed to the end name. Foreign keys and unique constraints whose names differ are already surfaced by the diff as `not-equal` and mapped to renames by the issue planner; primary keys (and any start tree whose foreign keys or uniques are unnamed) still pass through here. A database may already have the new name, as when Prisma 7 created it and the contract only now states it; the rename's postcheck then holds before it runs, and the runner skips it.
 */
export function constraintNameRenames(
  input: ConstraintNameRenameInput,
): readonly RenameConstraintCall[] {
  const { schemaName, from, to, previous, next, droppedConstraintNames } = input;
  const rename = (
    kind: 'primaryKey' | 'unique' | 'foreignKey',
    oldName: string,
    unchanged: { readonly name?: string } | undefined,
    derivedName: string,
  ): readonly RenameConstraintCall[] => {
    if (unchanged === undefined || droppedConstraintNames.has(oldName)) return [];
    const newName = unchanged.name ?? derivedName;
    return oldName === newName
      ? []
      : [new RenameConstraintCall(schemaName, to, kind, oldName, newName)];
  };

  const primaryKey =
    previous.primaryKey === undefined
      ? []
      : rename(
          'primaryKey',
          previous.primaryKey.name ?? defaultPrimaryKeyName(from),
          unchangedIn(previous.primaryKey, next.primaryKey === undefined ? [] : [next.primaryKey]),
          defaultPrimaryKeyName(to),
        );
  const uniques = previous.uniques.flatMap((unique) =>
    rename(
      'unique',
      unique.name ?? defaultUniqueName(from, unique.columns),
      unchangedIn(unique, next.uniques),
      defaultUniqueName(to, unique.columns),
    ),
  );
  const foreignKeys = previous.foreignKeys.flatMap((fk) =>
    rename(
      'foreignKey',
      fk.name ?? defaultForeignKeyName(from, fk.columns),
      unchangedIn(fk, next.foreignKeys),
      defaultForeignKeyName(to, fk.columns),
    ),
  );
  return [...primaryKey, ...uniques, ...foreignKeys];
}

/**
 * The constraint renames of a plan: {@link constraintNameRenames} for every table the start tree and the end contract both have, with the start tree as the plan's rename statements left it. The start tree comes from the start contract for `migration plan` and from the database for `db update`, so a database Prisma 8 created under derived names is renamed too once the contract states other names. A constraint one of `plannedCalls` drops is skipped: the plan adds it back under its end name, or not at all.
 */
export function plannedConstraintNameRenames(
  options: Pick<
    SqlMigrationPlannerPlanOptions,
    'contract' | 'schema' | 'policy' | 'frameworkComponents'
  >,
  plannedCalls: readonly PostgresOpFactoryCall[],
): readonly RenameConstraintCall[] {
  if (!options.policy.allowedOperationClasses.includes('widening')) return [];
  PostgresDatabaseSchemaNode.assert(options.schema);
  const startTablesBySchema = new Map(
    Object.values(options.schema.namespaces).map((namespace) => [
      namespace.schemaName,
      namespace.tables,
    ]),
  );
  const contract = options.contract;
  const end = postgresContractToSchema(contract, options.frameworkComponents);
  return Object.values(end.namespaces).flatMap((namespace) => {
    const startTables = startTablesBySchema.get(namespace.schemaName) ?? {};
    const schemaName =
      resolveNamespaceIdForDdlSchema(contract, namespace.schemaName) === UNBOUND_NAMESPACE_ID
        ? UNBOUND_NAMESPACE_ID
        : namespace.schemaName;
    return Object.entries(namespace.tables).flatMap(([tableName, next]) => {
      const previous = ownEntry(startTables, tableName);
      const droppedConstraintNames = new Set(
        plannedCalls.flatMap((call) =>
          call.factoryName === 'dropConstraint' &&
          call.schemaName === schemaName &&
          call.tableName === tableName
            ? [call.constraintName]
            : [],
        ),
      );
      return previous === undefined
        ? []
        : constraintNameRenames({
            schemaName,
            from: tableName,
            to: tableName,
            previous,
            next,
            droppedConstraintNames,
          });
    });
  });
}
