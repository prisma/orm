import type { SqlPlannerConflict } from '@internal/family-sql/control';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { issueOutcome } from '@internal/framework-components/control';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { PostgresPolicySchemaNode } from '../schema-ir/postgres-policy-schema-node';
import { PostgresTableSchemaNode } from '../schema-ir/postgres-table-schema-node';
import { PostgresSchemaNodeKind, type SqlSchemaDiffNode } from '../schema-ir/schema-node-kinds';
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

function droppedTableOf(
  issue: SchemaDiffIssue<SqlSchemaDiffNode>,
): PostgresTableSchemaNode | undefined {
  if (issueOutcome(issue) !== 'not-expected' || issue.actual === undefined) return undefined;
  return PostgresTableSchemaNode.is(issue.actual) ? issue.actual : undefined;
}

/**
 * Orders the drop of a table before the drop of each other table its policies use: Postgres refuses
 * to drop a table while a policy on another table uses it, and a table's own policies go with it.
 * Two dropped tables whose policies use each other get neither edge; the plan's check of blocked
 * drops then refuses them.
 */
export function orderTableDropsByPolicyUse(
  issues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[],
): readonly SchemaDiffIssue<SqlSchemaDiffNode>[] {
  const pathOf = new Map<string, readonly string[]>();
  for (const issue of issues) {
    const table = droppedTableOf(issue);
    const schemaName = issue.path[1];
    if (table !== undefined && schemaName !== undefined) {
      pathOf.set(addressKey({ schemaName, tableName: table.name }), issue.path);
    }
  }
  const usesOf = (issue: SchemaDiffIssue<SqlSchemaDiffNode>): ReadonlySet<string> =>
    new Set(
      (droppedTableOf(issue)?.policies ?? [])
        .flatMap(tablesUsedBy)
        .map(addressKey)
        .filter((key) => pathOf.has(key)),
    );
  const uses = new Map(issues.map((issue) => [issue, usesOf(issue)]));
  return issues.map((issue) => {
    const schemaName = issue.path[1];
    const table = droppedTableOf(issue);
    if (table === undefined || schemaName === undefined) return issue;
    const ownKey = addressKey({ schemaName, tableName: table.name });
    const extra = [...(uses.get(issue) ?? [])]
      .filter((key) => {
        const other = issues.find((candidate) => candidate.path === pathOf.get(key));
        return other === undefined || !(uses.get(other)?.has(ownKey) ?? false);
      })
      .flatMap((key) => {
        const path = pathOf.get(key);
        return path === undefined ? [] : [path];
      });
    return extra.length === 0
      ? issue
      : { ...issue, dependsOn: [...(issue.dependsOn ?? []), ...extra] };
  });
}

/**
 * Refuses each table drop that a live policy the plan keeps would block. Postgres refuses to drop a
 * table while a policy on another table uses it, so such a plan would fail when applied. The plan
 * never drops the policy to clear the way: dropping a policy changes who can read or write rows.
 * A policy the plan drops first, or whose own table it drops first, blocks nothing.
 */
export function policyBlockedTableDrops(input: {
  readonly calls: readonly PostgresOpFactoryCall[];
  readonly schema: PostgresDatabaseSchemaNode;
  readonly ddlSchemaOf: (schemaName: string) => string;
}): readonly SqlPlannerConflict[] {
  const { calls, ddlSchemaOf } = input;
  const tableDropAt = new Map<string, number>();
  const droppedPolicies = new Set<string>();
  calls.forEach((call, index) => {
    if (call instanceof DropTableCall) {
      tableDropAt.set(
        addressKey({ schemaName: ddlSchemaOf(call.schemaName), tableName: call.tableName }),
        index,
      );
    } else if (call instanceof DropPostgresRlsPolicyCall) {
      droppedPolicies.add(
        JSON.stringify([ddlSchemaOf(call.schemaName), call.tableName, call.policyName]),
      );
    }
  });
  if (tableDropAt.size === 0) return [];
  return Object.values(input.schema.namespaces).flatMap((namespace) =>
    Object.values(namespace.tables).flatMap((table) => {
      const ownDropAt =
        tableDropAt.get(addressKey({ schemaName: namespace.schemaName, tableName: table.name })) ??
        Number.POSITIVE_INFINITY;
      return table.policies
        .filter(
          (policy) =>
            !droppedPolicies.has(JSON.stringify([namespace.schemaName, table.name, policy.name])),
        )
        .flatMap((policy) =>
          tablesUsedBy(policy)
            .filter((used) => {
              const usedDropAt = tableDropAt.get(addressKey(used));
              return usedDropAt !== undefined && usedDropAt < ownDropAt;
            })
            .map(
              (used): SqlPlannerConflict => ({
                kind: 'rlsPolicyIncompatible',
                summary: `Table "${used.schemaName}.${used.tableName}" cannot be dropped: policy "${policy.name}" on table "${namespace.schemaName}.${table.name}" uses it, and this plan does not drop that policy.`,
                why: `Dropping a policy changes who can read or write rows, so Prisma does not drop a policy it does not manage. Drop or change policy "${policy.name}" yourself, then run the command again.`,
                location: {
                  namespaceId: namespace.schemaName,
                  entityKind: 'table',
                  entityName: table.name,
                  rlsPolicy: policy.name,
                },
              }),
            ),
        );
    }),
  );
}
