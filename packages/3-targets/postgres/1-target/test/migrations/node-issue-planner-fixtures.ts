import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import { SqlStorage, StorageTable, type StorageTypeInstance } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { applicationDomainOf } from '@repo/test-utils';
import { buildPostgresPlanDiff } from '../../src/core/migrations/diff-database-schema';
import {
  coalesceSubtreeIssues,
  planIssues as planNodeIssues,
} from '../../src/core/migrations/issue-planner';
import { PostgresSchema } from '../../src/core/postgres-schema';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { PostgresNamespaceSchemaNode } from '../../src/core/schema-ir/postgres-namespace-schema-node';
import type { PostgresTableSchemaNode } from '../../src/core/schema-ir/postgres-table-schema-node';
import { postgresTypeComponents, postgresTypeLookups } from '../postgres-type-lookups';

export type TableSpec = ConstructorParameters<typeof StorageTable>[0];

export function makeContract(
  tables: Record<string, TableSpec>,
  types?: Record<string, StorageTypeInstance>,
): Contract<SqlStorage> {
  const publicSchema = new PostgresSchema({
    id: 'public',
    entries: {
      table: Object.fromEntries(
        Object.entries(tables).map(([name, spec]) => [name, new StorageTable(spec)]),
      ),
    },
  });
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('node-planner'),
    storage: new SqlStorage({
      storageHash: coreHash('node-planner'),
      ...ifDefined('types', types),
      namespaces: { public: publicSchema },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

export function emptyRoot(): PostgresDatabaseSchemaNode {
  return new PostgresDatabaseSchemaNode({
    extensions: undefined,
    namespaces: {},
    roles: [],
    existingSchemas: ['public'],
    serverVersionNumber: undefined,
  });
}

/** The whole start and end trees `planIssues` takes, with a plan that may drop every foreign key. */
export function planTrees(
  startTree: PostgresDatabaseSchemaNode = emptyRoot(),
  endTree: PostgresDatabaseSchemaNode = emptyRoot(),
) {
  return {
    startTree,
    endTree,
    ownedSchemas: new Set<string>(),
    foreignKeyDropAuthority: () => 'allowed' as const,
  };
}

export function rootOf(
  tables: Record<string, PostgresTableSchemaNode>,
): PostgresDatabaseSchemaNode {
  return new PostgresDatabaseSchemaNode({
    extensions: undefined,
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables,
      }),
    },
    roles: [],
    existingSchemas: ['public'],
    serverVersionNumber: undefined,
  });
}

export function planFor(contract: Contract<SqlStorage>, actual: PostgresDatabaseSchemaNode) {
  const { issues, expected } = buildPostgresPlanDiff({
    contract,
    actualSchema: actual,
    frameworkComponents: postgresTypeComponents,
  });
  // Subtree coalescing is the planner's responsibility (per the differ's
  // contract) — the total differ emits an issue for every node in a
  // missing/extra subtree, redundant once the table-level call accounts for it.
  const coalesced = coalesceSubtreeIssues(issues);
  const result = planNodeIssues({
    issues: coalesced,
    toContract: contract,
    fromContract: null,
    schemaName: 'public',
    codecHooks: new Map(),
    types: postgresTypeLookups,
    ...planTrees(actual, expected),
    frameworkComponents: postgresTypeComponents,
    // The default per-issue mapper is what this suite pins — the real
    // strategy list is covered elsewhere (see module docstring).
    strategies: [],
  });
  if (!result.ok) throw new Error(`expected ok, got conflicts: ${JSON.stringify(result.failure)}`);
  return result.value.calls;
}
