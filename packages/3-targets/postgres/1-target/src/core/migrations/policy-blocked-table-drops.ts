import type { SqlPlannerConflict } from '@internal/family-sql/control';
import { ownEntry } from '../own-entry';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { PostgresPolicySchemaNode } from '../schema-ir/postgres-policy-schema-node';
import { PostgresSchemaNodeKind } from '../schema-ir/schema-node-kinds';
import {
  DropPostgresRlsPolicyCall,
  DropTableCall,
  type PostgresOpFactoryCall,
} from './op-factory-call';

interface TableAddress {
  readonly schemaName: string;
  readonly tableName: string;
}

function addressKey(address: TableAddress): string {
  return JSON.stringify([address.schemaName, address.tableName]);
}

/** The other tables a live policy's expressions use, from the dependencies introspection reads. */
function tablesUsedBy(policy: PostgresPolicySchemaNode): readonly TableAddress[] {
  return (policy.dependsOn ?? []).flatMap((ref) => {
    const [, namespace, table] = ref;
    if (
      ref.length !== 3 ||
      namespace?.nodeKind !== PostgresSchemaNodeKind.namespace ||
      table?.nodeKind !== PostgresSchemaNodeKind.table
    ) {
      return [];
    }
    if (namespace.id === policy.namespaceId && table.id === policy.tableName) return [];
    return [{ schemaName: namespace.id, tableName: table.id }];
  });
}

function blockedDropConflict(input: {
  readonly used: TableAddress;
  readonly policy: PostgresPolicySchemaNode;
  readonly schemaName: string;
  readonly tableName: string;
  readonly declared: boolean;
}): SqlPlannerConflict {
  const { used, policy, schemaName, tableName } = input;
  const usedName = `${used.schemaName}.${used.tableName}`;
  return {
    kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    summary: `Table "${usedName}" cannot be dropped: policy "${policy.name}" on table "${schemaName}.${tableName}" uses it.`,
    why: input.declared
      ? `The contract declares policy "${policy.name}". Change it in the contract so it no longer uses table "${usedName}", or keep table "${usedName}" in the contract; then run the command again.`
      : `Dropping a policy changes who can read or write rows, so Prisma does not drop a policy to make a table drop possible. Drop policy "${policy.name}" yourself, then run the command again.`,
    location: {
      namespaceId: schemaName,
      entityKind: 'table',
      entityName: tableName,
      rlsPolicy: policy.name,
    },
  };
}

/**
 * Refuses each table drop that a live policy on another table uses, whether the plan keeps that
 * table or drops it too. Postgres refuses to drop a table while a policy on another table uses it,
 * and the plan does not order drops around it: a correct order needs foreign keys and policies in
 * one graph, and coalescing has removed the foreign-key edges by then. Nor does it drop a policy to
 * clear the way, since dropping a policy changes who can read or write rows. A policy on the
 * dropped table itself goes with it, and a policy the plan drops anyway blocks nothing.
 */
export function policyBlockedTableDrops(input: {
  readonly calls: readonly PostgresOpFactoryCall[];
  readonly schema: PostgresDatabaseSchemaNode;
  readonly expected: PostgresDatabaseSchemaNode;
  readonly ddlSchemaOf: (schemaName: string) => string;
}): readonly SqlPlannerConflict[] {
  const { calls, ddlSchemaOf } = input;
  const droppedTables = new Set<string>();
  const droppedPolicies = new Set<string>();
  for (const call of calls) {
    if (call instanceof DropTableCall) {
      droppedTables.add(
        addressKey({ schemaName: ddlSchemaOf(call.schemaName), tableName: call.tableName }),
      );
    } else if (call instanceof DropPostgresRlsPolicyCall) {
      droppedPolicies.add(
        JSON.stringify([ddlSchemaOf(call.schemaName), call.tableName, call.policyName]),
      );
    }
  }
  if (droppedTables.size === 0) return [];
  return Object.values(input.schema.namespaces).flatMap((namespace) =>
    Object.values(namespace.tables).flatMap((table) => {
      const schemaName = namespace.schemaName;
      const declaredPolicies = new Set(
        (
          ownEntry(ownEntry(input.expected.namespaces, schemaName)?.tables, table.name)?.policies ??
          []
        ).map((policy) => policy.name),
      );
      return table.policies
        .filter(
          (policy) => !droppedPolicies.has(JSON.stringify([schemaName, table.name, policy.name])),
        )
        .flatMap((policy) =>
          tablesUsedBy(policy)
            .filter((used) => droppedTables.has(addressKey(used)))
            .map((used) =>
              blockedDropConflict({
                used,
                policy,
                schemaName,
                tableName: table.name,
                declared: declaredPolicies.has(policy.name),
              }),
            ),
        );
    }),
  );
}
