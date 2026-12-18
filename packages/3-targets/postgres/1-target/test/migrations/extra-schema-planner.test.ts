import type { Contract } from '@internal/contract/types';
import { coreHash, profileHash } from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { PostgresSchema } from '../../src/core/postgres-schema';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { PostgresNamespaceSchemaNode } from '../../src/core/schema-ir/postgres-namespace-schema-node';
import { PostgresTableSchemaNode } from '../../src/core/schema-ir/postgres-table-schema-node';
import { introspectedColumn, postgresTypeComponents } from '../postgres-type-lookups';

const stubLowerer: ExecuteRequestLowerer = {
  lower: () => ({ sql: 'stub', params: [] }),
  renderColumnDefault: async () => '',
  lowerToExecuteRequest: async () => ({ sql: 'stub', params: [] }),
};

const DB_UPDATE_POLICY = { allowedOperationClasses: ['additive', 'widening', 'destructive'] };

function contract(): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('extra-schema-planner-test'),
    storage: new SqlStorage({
      storageHash: coreHash('extra-schema-planner-test'),
      namespaces: {
        public: new PostgresSchema({
          id: 'public',
          entries: {
            table: {
              user: new StorageTable({
                columns: { id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false } },
                primaryKey: { columns: ['id'] },
                foreignKeys: [],
                uniques: [],
                indexes: [],
              }),
            },
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

function table(name: string): PostgresTableSchemaNode {
  return new PostgresTableSchemaNode({
    name,
    columns: { id: introspectedColumn({ name: 'id', typeText: 'int4', nullable: false }) },
    primaryKey: { columns: ['id'] },
    foreignKeys: [],
    uniques: [],
    indexes: [],
    rlsEnabled: false,
    policies: [],
  });
}

function liveWithExtraSchema(extraTables: Record<string, PostgresTableSchemaNode>) {
  return new PostgresDatabaseSchemaNode({
    extensions: undefined,
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables: { user: table('user') },
      }),
      analytics: new PostgresNamespaceSchemaNode({ schemaName: 'analytics', tables: extraTables }),
    },
    roles: [],
    existingSchemas: ['public', 'analytics'],
    serverVersionNumber: undefined,
  });
}

function plan(schema: PostgresDatabaseSchemaNode) {
  return createPostgresMigrationPlanner(stubLowerer).plan({
    contract: contract(),
    schema,
    policy: DB_UPDATE_POLICY,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
}

describe('a schema in the database that no contract declares, under the db update policy', () => {
  it.each([
    ['empty', {}],
    ['holding a table', { events: table('events') }],
  ])(
    'is left alone when %s, without reaching the namespace drift invariant',
    async (_, extraTables) => {
      const result = plan(liveWithExtraSchema(extraTables));
      if (result.kind !== 'success') throw new Error('expected the plan to succeed');
      const operations = await Promise.all(result.plan.operations);
      expect(operations.map((operation) => operation.id)).toEqual([]);
    },
  );
});
