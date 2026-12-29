import { coreHash, profileHash } from '@internal/contract/types';
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage, type StorageColumnInput } from '@internal/sql-contract/types';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import postgresAdapterDescriptor from '../../src/exports/control';
import { createTestPostgresControlAdapter } from './test-control-adapter';

type ColumnType = Pick<StorageColumnInput, 'dataType' | 'codecId' | 'typeParams' | 'many'>;

export const rawColumnType = (sql: string): ColumnType => ({
  dataType: 'sql/raw',
  codecId: 'sql/raw@1',
  typeParams: { sql },
});

function contractWithColumn(column: ColumnType) {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('column-type-change'),
    storage: new SqlStorage({
      storageHash: coreHash(JSON.stringify(column)),
      namespaces: {
        public: postgresCreateNamespace({
          id: 'public',
          entries: {
            table: {
              item: {
                columns: { value: { ...column, nullable: true } },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              },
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
  } as const;
}

/** The class and label of each operation `migration plan` writes between two contracts whose one column changes from `from` to `to`. */
export async function planColumnTypeChange(
  from: ColumnType,
  to: ColumnType,
  extensions: readonly SqlControlExtensionDescriptor<'postgres'>[] = [],
): Promise<readonly string[]> {
  const frameworkComponents = [postgresTargetDescriptor, postgresAdapterDescriptor, ...extensions];
  const { migrations } = postgresTargetDescriptor;
  const fromContract = contractWithColumn(from);
  const result = migrations.createPlanner(createTestPostgresControlAdapter()).plan({
    contract: contractWithColumn(to),
    schema: migrations.contractToSchema(fromContract, frameworkComponents),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result, null, 2));
  const operations = await Promise.all(result.plan.operations);
  return operations.map((operation) => `${operation.operationClass}: ${operation.label}`);
}
