import type { SqlPlannerConflict } from '@internal/family-sql/control';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { issueOutcome } from '@internal/framework-components/control';
import { ownEntry } from '../own-entry';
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
 * The strongly connected component of each key of `uses`, by Tarjan's algorithm: two keys share one
 * exactly when they lie on a common cycle.
 */
function componentsOf(
  keys: readonly string[],
  uses: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, number> {
  const index = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const componentOf = new Map<string, number>();
  const visit = (key: string): void => {
    index.set(key, index.size);
    lowLink.set(key, index.get(key) ?? 0);
    stack.push(key);
    onStack.add(key);
    for (const used of uses.get(key) ?? []) {
      if (!index.has(used)) {
        visit(used);
        lowLink.set(key, Math.min(lowLink.get(key) ?? 0, lowLink.get(used) ?? 0));
      } else if (onStack.has(used)) {
        lowLink.set(key, Math.min(lowLink.get(key) ?? 0, index.get(used) ?? 0));
      }
    }
    if (lowLink.get(key) !== index.get(key)) return;
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      onStack.delete(member);
      componentOf.set(member, index.get(key) ?? 0);
      if (member === key) break;
    }
  };
  for (const key of keys) {
    if (!index.has(key)) visit(key);
  }
  return componentOf;
}

function isAtOrWithin(path: readonly string[], ancestor: readonly string[]): boolean {
  return (
    path.length >= ancestor.length && ancestor.every((segment, index) => path[index] === segment)
  );
}

/**
 * Orders the drops of tables whose policies use other dropped tables. Postgres refuses to drop a
 * table while a policy on another table uses it, and a table's own policies go with it, so a table
 * is dropped before each other dropped table its policies use. Tables that need each other dropped
 * first, through their policies or their policies and foreign keys, can't be ordered that way. Their
 * policy uses within the cycle get no order here, and `policyBlockedTableDrops` refuses the plan.
 * Dropping those policies to break the cycle is an open design question: the data protection
 * policy counts every policy drop as an access change.
 */
export function orderTableDropsByPolicyUse(
  issues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[],
): readonly SchemaDiffIssue<SqlSchemaDiffNode>[] {
  const dropped = new Map<string, SchemaDiffIssue<SqlSchemaDiffNode>>();
  for (const issue of issues) {
    const table = droppedTableOf(issue);
    const schemaName = issue.path[1];
    if (table !== undefined && schemaName !== undefined) {
      dropped.set(addressKey({ schemaName, tableName: table.name }), issue);
    }
  }
  const policyUses = new Map(
    [...dropped].map(([key, issue]) => {
      const table = droppedTableOf(issue);
      const used = (table?.policies ?? [])
        .flatMap(tablesUsedBy)
        .map(addressKey)
        .filter((usedKey) => usedKey !== key && dropped.has(usedKey));
      return [key, new Set(used)];
    }),
  );
  const droppedKeyAt = (path: readonly string[]): string | undefined =>
    [...dropped].find(([, issue]) => isAtOrWithin(path, issue.path))?.[0];
  const allUses = new Map(
    [...dropped].map(([key, issue]) => {
      const existing = (issue.dependsOn ?? []).flatMap((path) => {
        const usedKey = droppedKeyAt(path);
        return usedKey === undefined || usedKey === key ? [] : [usedKey];
      });
      return [key, new Set([...existing, ...(policyUses.get(key) ?? [])])];
    }),
  );
  const componentOf = componentsOf([...dropped.keys()], allUses);

  return issues.map((issue) => {
    const schemaName = issue.path[1];
    const table = droppedTableOf(issue);
    if (table === undefined || schemaName === undefined) return issue;
    const key = addressKey({ schemaName, tableName: table.name });
    const extra = [...(policyUses.get(key) ?? [])].flatMap((used) => {
      const target = dropped.get(used);
      return target === undefined || componentOf.get(used) === componentOf.get(key)
        ? []
        : [target.path];
    });
    return extra.length === 0
      ? issue
      : { ...issue, dependsOn: [...(issue.dependsOn ?? []), ...extra] };
  });
}

function blockedDropConflict(input: {
  readonly used: TableAddress;
  readonly policy: PostgresPolicySchemaNode;
  readonly schemaName: string;
  readonly tableName: string;
  readonly declared: boolean;
  readonly ownTableDropped: boolean;
}): SqlPlannerConflict {
  const { used, policy, schemaName, tableName } = input;
  const usedName = `${used.schemaName}.${used.tableName}`;
  const ownName = `${schemaName}.${tableName}`;
  if (input.ownTableDropped) {
    return {
      kind: 'rlsPolicyIncompatible',
      summary: `Tables "${usedName}" and "${ownName}" cannot be dropped in any order: policy "${policy.name}" on table "${ownName}" uses table "${usedName}", so table "${ownName}" has to be dropped first, but table "${usedName}" also has to be dropped before table "${ownName}".`,
      why: `This plan drops tables that each have to be dropped before the other, through their policies or a policy and a foreign key. Prisma does not drop a policy to break such a cycle, because the data protection policy counts every policy drop as an access change. Drop policy "${policy.name}" yourself, or drop the tables yourself, then run the command again.`,
      location: {
        namespaceId: schemaName,
        entityKind: 'table',
        entityName: tableName,
        rlsPolicy: policy.name,
      },
    };
  }
  return {
    kind: 'rlsPolicyIncompatible',
    summary: `Table "${usedName}" cannot be dropped: policy "${policy.name}" on table "${ownName}" uses it, and this plan does not drop that policy.`,
    why: input.declared
      ? `The contract declares policy "${policy.name}". Change it in the contract so it no longer uses table "${usedName}", or keep table "${usedName}" in the contract; then run the command again.`
      : `Dropping a policy changes who can read or write rows, so Prisma does not drop a policy it does not manage. Drop or change policy "${policy.name}" yourself, then run the command again.`,
    location: {
      namespaceId: schemaName,
      entityKind: 'table',
      entityName: tableName,
      rlsPolicy: policy.name,
    },
  };
}

/**
 * Refuses each table drop that a live policy the plan keeps would block. Postgres refuses to drop a
 * table while a policy on another table uses it, so such a plan would fail when applied. The plan
 * never drops a policy the contract does not declare to clear the way: dropping a policy changes who
 * can read or write rows. A policy the plan drops first, or whose own table it drops first, blocks
 * nothing. A policy whose own table the plan drops later blocks only in a cycle, which
 * `orderTableDropsByPolicyUse` leaves unordered.
 */
export function policyBlockedTableDrops(input: {
  readonly calls: readonly PostgresOpFactoryCall[];
  readonly schema: PostgresDatabaseSchemaNode;
  readonly expected: PostgresDatabaseSchemaNode;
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
      const schemaName = namespace.schemaName;
      const ownDropAt =
        tableDropAt.get(addressKey({ schemaName, tableName: table.name })) ??
        Number.POSITIVE_INFINITY;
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
            .filter((used) => {
              const usedDropAt = tableDropAt.get(addressKey(used));
              return usedDropAt !== undefined && usedDropAt < ownDropAt;
            })
            .map((used) =>
              blockedDropConflict({
                used,
                policy,
                schemaName,
                tableName: table.name,
                declared: declaredPolicies.has(policy.name),
                ownTableDropped: ownDropAt !== Number.POSITIVE_INFINITY,
              }),
            ),
        );
    }),
  );
}
