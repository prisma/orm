/**
 * A live policy the plan leaves alone can use a table the plan drops: Postgres then refuses the
 * `DROP TABLE` (2BP01). The planner never drops such a policy to clear the way, since dropping a
 * policy changes who can read or write rows. It orders the drops so a policy goes with its own
 * table first, and otherwise refuses the plan.
 */

import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import type { SchemaNodeRef, SchemaOwnership } from '@internal/framework-components/control';
import { APP_SPACE_ID, planOriginOf } from '@internal/framework-components/control';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { parseNaming } from '@internal/sql-schema-ir/naming';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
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
): PostgresPolicySchemaNode {
  return new PostgresPolicySchemaNode({
    naming: parseNaming(`${tableName}_read_a1b2c3d4`, `${tableName}_read`),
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

async function planOpIds(
  contract: Contract<SqlStorage>,
  schema: PostgresDatabaseSchemaNode,
): Promise<readonly string[]> {
  const result = plan(contract, schema);
  if (result.kind !== 'success') {
    throw new Error(`expected a plan, got ${JSON.stringify(result)}`);
  }
  const ops = await Promise.all(result.plan.operations);
  return ops.map((op) => op.id);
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

  it('refuses the plan when two dropped tables each carry a policy that uses the other', () => {
    const contract = contractDeclaring({ public: ['kept'] });
    const schema = liveDatabase({
      public: [
        liveTable('kept'),
        liveTable('left', [
          policyUsing('public', 'left', { schemaName: 'public', tableName: 'right' }),
        ]),
        liveTable('right', [
          policyUsing('public', 'right', { schemaName: 'public', tableName: 'left' }),
        ]),
      ],
    });

    const result = plan(contract, schema);

    expect(result.kind).toBe('failure');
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
