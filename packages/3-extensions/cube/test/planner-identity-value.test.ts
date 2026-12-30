import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import { createPostgresBuiltinCodecLookup } from '@internal/adapter-postgres/test';
import { coreHash, profileHash, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import postgresTargetDescriptor from '@internal/target-postgres/control';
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
import { introspectedColumn } from '../../../2-sql-family/1-core/contract/test/introspected-column';
import { createTestPostgresControlAdapter } from '../../../3-targets/postgres/2-adapter/test/helpers/test-control-adapter';
import cubeExtensionDescriptor from '../src/exports/control';

async function planAddingRequiredCubeColumn(columnDefault?: {
  readonly kind: 'function';
  readonly expression: string;
}) {
  const planner = createPostgresMigrationPlanner(
    createTestPostgresControlAdapter(
      createPostgresBuiltinCodecLookup(),
      createPostgresBuiltinDataTypeLookup(),
    ),
  );
  const contract = {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('test'),
    storage: new SqlStorage({
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: postgresCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: {
              user: {
                columns: {
                  id: { many: false, dataType: 'pg/uuid', codecId: 'pg/uuid@1', nullable: false },
                  position: {
                    many: false,
                    dataType: 'cube/cube',
                    codecId: 'pg/cube@1',
                    nullable: false,
                    ...(columnDefault === undefined ? {} : { default: columnDefault }),
                  },
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              },
            },
          },
        }),
      },
      storageHash: coreHash('contract'),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  } as const;
  const schema = new PostgresDatabaseSchemaNode({
    extensions: undefined,
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables: {
          user: new PostgresTableSchemaNode({
            name: 'user',
            columns: {
              id: introspectedColumn(
                { name: 'id', typeText: 'uuid', nullable: false },
                postgresDataTypes,
              ),
            },
            primaryKey: { columns: ['id'] },
            uniques: [],
            foreignKeys: [],
            indexes: [],
            rlsEnabled: false,
          }),
        },
      }),
    },
    roles: [],
    existingSchemas: [],
    serverVersionNumber: undefined,
  });
  const result = planner.plan({
    contract,
    schema,
    policy: INIT_ADDITIVE_POLICY,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: [
      postgresTargetDescriptor,
      postgresAdapterDescriptor,
      cubeExtensionDescriptor,
    ],
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error('expected planner success');
  const operations = await Promise.all(result.plan.operations);
  const addPosition = operations.find(
    (operation) => operation.id.startsWith('column.') && operation.id.endsWith('user.position'),
  );
  if (addPosition === undefined) throw new Error('expected an operation adding user.position');
  return addPosition;
}

describe('adding a required cube column with no default to an existing table', () => {
  it('adds the column only when the table is empty', async () => {
    const addPosition = await planAddingRequiredCubeColumn();

    expect({
      precheck: addPosition.precheck.map((check) => check.sql),
      execute: addPosition.execute.map((step) => step.sql),
    }).toEqual({
      precheck: [
        'SELECT NOT EXISTS (SELECT 1 AS "one" FROM "information_schema"."columns" WHERE ("table_schema" = current_schema() AND "table_name" = $1 AND "column_name" = $2)) AS "result"',
        'SELECT NOT EXISTS (SELECT 1 AS "one" FROM "user" LIMIT 1) AS "result"',
      ],
      execute: ['ALTER TABLE "user" ADD COLUMN "position" cube NOT NULL'],
    });
  });

  it('adds a column with a default to a table with rows', async () => {
    const addPosition = await planAddingRequiredCubeColumn({
      kind: 'function',
      expression: "'(0, 0)'::cube",
    });

    expect({
      prechecks: addPosition.precheck.length,
      execute: addPosition.execute.map((step) => step.sql),
    }).toEqual({
      prechecks: 1,
      execute: [expect.stringContaining('DEFAULT')],
    });
  });
});
