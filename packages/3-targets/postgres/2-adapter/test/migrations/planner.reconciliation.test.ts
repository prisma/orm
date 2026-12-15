import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { DataType } from '@internal/framework-components/codec';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage } from '@internal/sql-contract/types';
import type { SqlColumnIRInput } from '@internal/sql-schema-ir/types';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import { createPostgresMigrationPlanner } from '@internal/target-postgres/planner';
import { createPostgresBuiltinDataTypeLookup } from '@internal/target-postgres/test';
import {
  PostgresDatabaseSchemaNode,
  PostgresNamespaceSchemaNode,
  PostgresTableSchemaNode,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { introspectedColumn as introspectedColumnOver } from '../../../../../2-sql-family/1-core/contract/test/introspected-column';
import { createTestPostgresControlAdapter } from '../helpers/test-control-adapter';
import { postgresComponents } from './fixtures/postgres-components';

const introspectedColumn = (
  column: SqlColumnIRInput,
  dataTypes: readonly DataType[] = postgresDataTypes,
) => introspectedColumnOver(column, dataTypes);

const RECONCILIATION_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

const WIDENING_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening'],
};

describe('PostgresMigrationPlanner - reconciliation planning', () => {
  const planner = createPostgresMigrationPlanner(
    createTestPostgresControlAdapter(
      createPostgresBuiltinCodecLookup(),
      createPostgresBuiltinDataTypeLookup(),
    ),
  );

  it('plans destructive drop for extra column when policy allows destructive', async () => {
    const contract = createContract({
      user: {
        columns: {
          id: { dataType: 'pg/uuid', codecId: 'pg/uuid@1', nullable: false },
          email: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
        },
        primaryKey: { columns: ['id'] },
        uniques: [],
        indexes: [],
        foreignKeys: [],
      },
    });

    const schema = new PostgresDatabaseSchemaNode({
      extensions: undefined,
      namespaces: {
        public: new PostgresNamespaceSchemaNode({
          schemaName: 'public',
          tables: {
            user: new PostgresTableSchemaNode({
              name: 'user',
              columns: {
                id: introspectedColumn({ name: 'id', typeText: 'uuid', nullable: false }),
                email: introspectedColumn({ name: 'email', typeText: 'text', nullable: false }),
                legacyEmail: introspectedColumn({
                  name: 'legacyEmail',
                  typeText: 'text',
                  nullable: true,
                }),
              },
              primaryKey: { columns: ['id'] },
              uniques: [],
              foreignKeys: [],
              indexes: [],
              policies: [],
              rlsEnabled: false,
            }),
          },
        }),
      },
      serverVersionNumber: undefined,
      roles: [],
      existingSchemas: [],
    });

    const result = planner.plan({
      contract,
      schema,
      policy: RECONCILIATION_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents: postgresComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });

    expect(result.kind).toBe('success');
    if (result.kind !== 'success') {
      throw new Error(`expected planner success, got: ${JSON.stringify(result)}`);
    }
    expect(await Promise.all(result.plan.operations)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'dropColumn.user.legacyEmail',
          operationClass: 'destructive',
        }),
      ]),
    );
  });

  it('plans widening operation for nullability relaxation when policy allows widening', async () => {
    const contract = createContract({
      user: {
        columns: {
          id: { dataType: 'pg/uuid', codecId: 'pg/uuid@1', nullable: false },
          email: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: true },
        },
        primaryKey: { columns: ['id'] },
        uniques: [],
        indexes: [],
        foreignKeys: [],
      },
    });

    const schema = new PostgresDatabaseSchemaNode({
      extensions: undefined,
      namespaces: {
        public: new PostgresNamespaceSchemaNode({
          schemaName: 'public',
          tables: {
            user: new PostgresTableSchemaNode({
              name: 'user',
              columns: {
                id: introspectedColumn({ name: 'id', typeText: 'uuid', nullable: false }),
                email: introspectedColumn({ name: 'email', typeText: 'text', nullable: false }),
              },
              primaryKey: { columns: ['id'] },
              uniques: [],
              foreignKeys: [],
              indexes: [],
              policies: [],
              rlsEnabled: false,
            }),
          },
        }),
      },
      serverVersionNumber: undefined,
      roles: [],
      existingSchemas: [],
    });

    const result = planner.plan({
      contract,
      schema,
      policy: WIDENING_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents: postgresComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });

    expect(result.kind).toBe('success');
    if (result.kind !== 'success') {
      throw new Error(`expected planner success, got: ${JSON.stringify(result)}`);
    }
    expect(await Promise.all(result.plan.operations)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'alterNullability.dropNotNull.user.email',
          operationClass: 'widening',
        }),
      ]),
    );
  });

  it('returns conflict when destructive operation is required but policy forbids it', () => {
    const contract = createContract({
      user: {
        columns: {
          id: { dataType: 'pg/uuid', codecId: 'pg/uuid@1', nullable: false },
        },
        primaryKey: { columns: ['id'] },
        uniques: [],
        indexes: [],
        foreignKeys: [],
      },
    });

    const schema = new PostgresDatabaseSchemaNode({
      extensions: undefined,
      namespaces: {
        public: new PostgresNamespaceSchemaNode({
          schemaName: 'public',
          tables: {
            user: new PostgresTableSchemaNode({
              name: 'user',
              columns: {
                id: introspectedColumn({ name: 'id', typeText: 'uuid', nullable: false }),
                legacyEmail: introspectedColumn({
                  name: 'legacyEmail',
                  typeText: 'text',
                  nullable: true,
                }),
              },
              primaryKey: { columns: ['id'] },
              uniques: [],
              foreignKeys: [],
              indexes: [],
              policies: [],
              rlsEnabled: false,
            }),
          },
        }),
      },
      serverVersionNumber: undefined,
      roles: [],
      existingSchemas: [],
    });

    const result = planner.plan({
      contract,
      schema,
      policy: WIDENING_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents: postgresComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });

    expect(result).toMatchObject({
      kind: 'failure',
      conflicts: [expect.objectContaining({ kind: 'missingButNonAdditive' })],
    });
  });
});

function createContract(
  tables: Record<string, import('@internal/sql-contract/types').StorageTableInput>,
): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('test'),
    storage: new SqlStorage({
      storageHash: coreHash('reconciliation-contract'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: postgresCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: { table: tables },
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
