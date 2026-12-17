/**
 * A live policy the plan leaves alone can use a table the plan drops: Postgres then refuses the
 * `DROP TABLE` (2BP01). The planner never drops such a policy to clear the way, since dropping a
 * policy changes who can read or write rows. It orders the drops so a policy goes with its own
 * table first. Where that order is impossible, as in a cycle, it refuses the plan.
 */

import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import type {
  MigrationPlanOperation,
  SchemaNodeRef,
  SchemaOwnership,
} from '@internal/framework-components/control';
import { APP_SPACE_ID, planOriginOf } from '@internal/framework-components/control';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { parseNaming } from '@internal/sql-schema-ir/naming';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { PostgresRlsEnablement } from '../../src/core/postgres-rls-enablement';
import { PostgresRlsPolicy } from '../../src/core/postgres-rls-policy';
import { PostgresSchema } from '../../src/core/postgres-schema';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { PostgresNamespaceSchemaNode } from '../../src/core/schema-ir/postgres-namespace-schema-node';
import { PostgresPolicySchemaNode } from '../../src/core/schema-ir/postgres-policy-schema-node';
import { PostgresTableSchemaNode } from '../../src/core/schema-ir/postgres-table-schema-node';
import { introspectedColumn, postgresTypeComponents } from '../postgres-type-lookups';

const stubLowerer: ExecuteRequestLowerer = {
  lower: () => ({ sql: 'stub', params: [] }),
  renderColumnDefault: async () => '',
  lowerToExecuteRequest: async () => ({ sql: 'stub', params: [] }),
};

function tableRef(schemaName: string, tableName: string): SchemaNodeRef {
  return [
    { nodeKind: 'postgres-database', id: 'database' },
    { nodeKind: 'postgres-namespace', id: schemaName },
    { nodeKind: 'postgres-table', id: tableName },
  ];
}

function policyUsing(
  schemaName: string,
  tableName: string,
  used: { readonly schemaName: string; readonly tableName: string },
  prefix = `${tableName}_read`,
): PostgresPolicySchemaNode {
  return new PostgresPolicySchemaNode({
    naming: parseNaming(`${prefix}_a1b2c3d4`, prefix),
    tableName,
    namespaceId: schemaName,
    operation: 'select',
    roles: ['authenticated'],
    using: `(exists (select 1 from ${used.schemaName}.${used.tableName}))`,
    permissive: true,
    withCheck: undefined,
    dependsOn: [tableRef(schemaName, tableName), tableRef(used.schemaName, used.tableName)],
  });
}

function liveTable(
  name: string,
  policies: readonly PostgresPolicySchemaNode[] = [],
): PostgresTableSchemaNode {
  return new PostgresTableSchemaNode({
    name,
    columns: { id: introspectedColumn({ name: 'id', typeText: 'int4', nullable: false }) },
    primaryKey: { columns: ['id'] },
    foreignKeys: [],
    uniques: [],
    indexes: [],
    policies: [...policies],
    rlsEnabled: policies.length > 0,
  });
}

function storageTable(): StorageTable {
  return new StorageTable({
    columns: { id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false } },
    primaryKey: { columns: ['id'] },
    foreignKeys: [],
    uniques: [],
    indexes: [],
  });
}

function contractDeclaring(
  tables: Readonly<Record<string, readonly string[]>>,
): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('rls-unmanaged-policy-blockers'),
    storage: new SqlStorage({
      storageHash: coreHash('rls-unmanaged-policy-blockers'),
      namespaces: Object.fromEntries(
        Object.entries(tables).map(([id, names]) => [
          id,
          new PostgresSchema({
            id,
            entries: { table: Object.fromEntries(names.map((name) => [name, storageTable()])) },
          }),
        ]),
      ),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

function liveDatabase(
  namespaces: Readonly<Record<string, readonly PostgresTableSchemaNode[]>>,
): PostgresDatabaseSchemaNode {
  return new PostgresDatabaseSchemaNode({
    extensions: undefined,
    namespaces: Object.fromEntries(
      Object.entries(namespaces).map(([schemaName, tables]) => [
        schemaName,
        new PostgresNamespaceSchemaNode({
          schemaName,
          tables: Object.fromEntries(tables.map((table) => [table.name, table])),
        }),
      ]),
    ),
    roles: [],
    existingSchemas: Object.keys(namespaces),
    serverVersionNumber: undefined,
  });
}

function plan(
  contract: Contract<SqlStorage>,
  schema: PostgresDatabaseSchemaNode,
  ownership?: SchemaOwnership,
) {
  return createPostgresMigrationPlanner(stubLowerer).plan({
    contract,
    schema,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: null,
    origin: planOriginOf(null),
    statements: [],
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
    ...(ownership === undefined ? {} : { ownership }),
  });
}

async function planOps(
  contract: Contract<SqlStorage>,
  schema: PostgresDatabaseSchemaNode,
): Promise<readonly MigrationPlanOperation[]> {
  const result = plan(contract, schema);
  if (result.kind !== 'success') {
    throw new Error(`expected a plan, got ${JSON.stringify(result)}`);
  }
  return Promise.all(result.plan.operations);
}

async function planOpIds(
  contract: Contract<SqlStorage>,
  schema: PostgresDatabaseSchemaNode,
): Promise<readonly string[]> {
  return (await planOps(contract, schema)).map((op) => op.id);
}

const DEPENDEE = { schemaName: 'public', tableName: 'dependee' };

describe('a policy the plan leaves alone that uses a table the plan drops', () => {
  it('refuses the plan when the policy is on a table in a schema with no declared tables', () => {
    const contract = contractDeclaring({ public: ['kept'], enums: [] });
    const policy = policyUsing('enums', 'dependent', DEPENDEE);
    const schema = liveDatabase({
      public: [liveTable('kept'), liveTable('dependee')],
      enums: [liveTable('dependent', [policy])],
    });

    const result = plan(contract, schema);

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts).toEqual([
      {
        kind: 'rlsPolicyIncompatible',
        summary: `Table "public.dependee" cannot be dropped: policy "${policy.name}" on table "enums.dependent" uses it, and this plan does not drop that policy.`,
        why: `Dropping a policy changes who can read or write rows, so Prisma does not drop a policy it does not manage. Drop or change policy "${policy.name}" yourself, then run the command again.`,
        location: {
          namespaceId: 'enums',
          entityKind: 'table',
          entityName: 'dependent',
          rlsPolicy: policy.name,
        },
      },
    ]);
  });

  it('refuses the plan when the policy is on a table another space owns', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [
        liveTable('kept'),
        liveTable('dependee'),
        liveTable('dependent', [policyUsing('public', 'dependent', DEPENDEE)]),
      ],
    });
    const ownership: SchemaOwnership = {
      declaresEntity: (coordinate) => coordinate.entityName === 'dependent',
      namespaceDeclaringSpaces: () => [],
    };

    const result = plan(contract, schema, ownership);

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map(({ location }) => location?.entityName)).toEqual(['dependent']);
  });

  it('drops the table that carries the policy before the table the policy uses', async () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [
        liveTable('kept'),
        liveTable('dependee'),
        liveTable('dependent', [policyUsing('public', 'dependent', DEPENDEE)]),
      ],
    });

    expect(await planOpIds(contract, schema)).toEqual([
      'dropTable.dependent',
      'dropTable.dependee',
    ]);
  });
});

describe('dropped tables that need each other dropped first', () => {
  const uses = (from: string, to: string) =>
    liveTable(from, [policyUsing('public', from, { schemaName: 'public', tableName: to })]);

  const blockingPolicies = (result: ReturnType<typeof plan>) =>
    result.kind === 'failure'
      ? result.conflicts.map(({ kind, location }) => [kind, location?.rlsPolicy])
      : result.kind;

  it('refuses a two-table cycle of policies and drops no policy', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [liveTable('kept'), uses('left', 'right'), uses('right', 'left')],
    });

    expect(blockingPolicies(plan(contract, schema))).toEqual([
      ['rlsPolicyIncompatible', 'right_read_a1b2c3d4'],
    ]);
  });

  it('says the tables form a cycle and that dropping the tables by hand also works', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [liveTable('kept'), uses('left', 'right'), uses('right', 'left')],
    });

    const result = plan(contract, schema);

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map(({ summary, why }) => ({ summary, why }))).toEqual([
      {
        summary:
          'Tables "public.left" and "public.right" cannot be dropped in any order: policy "right_read_a1b2c3d4" on table "public.right" uses table "public.left", so table "public.right" has to be dropped first, but table "public.left" also has to be dropped before table "public.right".',
        why: 'This plan drops tables that each have to be dropped before the other, through their policies or a policy and a foreign key. Prisma does not drop a policy to break such a cycle, because the data protection policy counts every policy drop as an access change. Drop policy "right_read_a1b2c3d4" yourself, or drop the tables yourself, then run the command again.',
      },
    ]);
  });

  it('still orders a cycle table before a table outside the cycle that its policy uses', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [
        liveTable('kept'),
        liveTable('a'),
        uses('b', 'c'),
        liveTable('c', [
          policyUsing('public', 'c', { schemaName: 'public', tableName: 'b' }),
          policyUsing('public', 'c', { schemaName: 'public', tableName: 'a' }, 'c_also'),
        ]),
      ],
    });

    expect(blockingPolicies(plan(contract, schema))).toEqual([
      ['rlsPolicyIncompatible', 'c_read_a1b2c3d4'],
    ]);
  });

  it('refuses a three-table cycle of policies', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [liveTable('kept'), uses('a', 'b'), uses('b', 'c'), uses('c', 'a')],
    });

    expect(blockingPolicies(plan(contract, schema))).toEqual([
      ['rlsPolicyIncompatible', 'c_read_a1b2c3d4'],
    ]);
  });

  it('refuses a cycle of a foreign key and a policy', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const referencing = new PostgresTableSchemaNode({
      name: 'a',
      columns: {
        id: introspectedColumn({ name: 'id', typeText: 'int4', nullable: false }),
        b_id: introspectedColumn({ name: 'b_id', typeText: 'int4', nullable: false }),
      },
      primaryKey: { columns: ['id'] },
      foreignKeys: [
        {
          columns: ['b_id'],
          referencedTable: 'b',
          referencedSchema: 'public',
          referencedColumns: ['id'],
          dependsOn: [tableRef('public', 'b')],
        },
      ],
      uniques: [],
      indexes: [],
      policies: [],
      rlsEnabled: false,
    });
    const schema = liveDatabase({ public: [liveTable('kept'), referencing, uses('b', 'a')] });

    expect(blockingPolicies(plan(contract, schema))).toEqual([
      ['rlsPolicyIncompatible', 'b_read_a1b2c3d4'],
    ]);
  });

  it('keeps a cycle the control policy keeps', async () => {
    const contract: Contract<SqlStorage> = {
      ...contractDeclaring({ public: ['kept'] }),
      defaultControlPolicy: 'tolerated',
    };
    const schema = liveDatabase({
      public: [liveTable('kept'), uses('left', 'right'), uses('right', 'left')],
    });

    expect(await planOpIds(contract, schema)).toEqual([]);
  });

  it('orders tables outside a cycle of policies and refuses the cycle', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [liveTable('kept'), uses('a', 'b'), uses('b', 'a'), uses('tail', 'a')],
    });

    expect(blockingPolicies(plan(contract, schema))).toEqual([
      ['rlsPolicyIncompatible', 'a_read_a1b2c3d4'],
    ]);
  });
});

describe('a policy the plan drops that uses a table the plan drops', () => {
  it('drops the policy first and plans', async () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [liveTable('kept', [policyUsing('public', 'kept', DEPENDEE)]), liveTable('dependee')],
    });

    expect(await planOpIds(contract, schema)).toEqual([
      'rlsPolicy.public.kept.kept_read_a1b2c3d4.drop',
      'dropTable.dependee',
      'rowLevelSecurity.public.kept.disable',
    ]);
  });
});

describe('a policy the contract declares that uses a table the plan drops', () => {
  it('refuses the plan, and says to change the policy in the contract', () => {
    const policy = policyUsing('public', 'kept', DEPENDEE);
    const base = contractDeclaring({ public: ['kept'] });
    const contract: Contract<SqlStorage> = {
      ...base,
      storage: new SqlStorage({
        storageHash: coreHash('rls-unmanaged-policy-blockers-declared'),
        namespaces: {
          public: new PostgresSchema({
            id: 'public',
            entries: {
              table: { kept: storageTable() },
              policy: {
                [policy.name]: new PostgresRlsPolicy({
                  naming: parseNaming(policy.name, policy.prefix),
                  tableName: 'kept',
                  namespaceId: 'public',
                  operation: policy.operation,
                  roles: [...policy.roles],
                  using: policy.using,
                  withCheck: undefined,
                  permissive: true,
                }),
              },
              rls: {
                kept: new PostgresRlsEnablement({ tableName: 'kept', namespaceId: 'public' }),
              },
            },
          }),
        },
      }),
    };
    const schema = liveDatabase({ public: [liveTable('kept', [policy]), liveTable('dependee')] });

    const result = plan(contract, schema);

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map(({ why }) => why)).toEqual([
      `The contract declares policy "${policy.name}". Change it in the contract so it no longer uses table "public.dependee", or keep table "public.dependee" in the contract; then run the command again.`,
    ]);
  });
});
