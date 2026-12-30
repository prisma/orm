import type { Contract } from '@internal/contract/types';
import { type SqlControlTargetDescriptor, sqlTypeLookupsOf } from '@internal/family-sql/control';
import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import {
  type ControlTargetInstance,
  type MigrationPlanner,
  type MigrationRunner,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { contractSpaceFromJson } from '@internal/migration-tools/spaces';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { SqlStorage } from '@internal/sql-contract/types';
import { relationalNodeEntityKind, relationalNodeGranularity } from '@internal/sql-schema-ir/types';
import { setFallbackTemporal } from '@internal/type-implementations/temporal';
import { blindCast } from '@internal/utils/casts';
import { Temporal as fallbackTemporal } from 'temporal-polyfill/full/implementation';
import createTablesMetadata from '../../../migrations/20261201T1200_create_prisma_tables/migration.json' with {
  type: 'json',
};
import createTablesOps from '../../../migrations/20261201T1200_create_prisma_tables/ops.json' with {
  type: 'json',
};
import renameUnboundNamespaceMetadata from '../../../migrations/20261214T1419_rename_unbound_namespace/migration.json' with {
  type: 'json',
};
import renameUnboundNamespaceOps from '../../../migrations/20261214T1419_rename_unbound_namespace/ops.json' with {
  type: 'json',
};
import headRef from '../../../migrations/refs/head.json' with { type: 'json' };
import contractJson from '../../contract.json' with { type: 'json' };
import { sqliteTargetDescriptorMeta } from '../descriptor-meta';
import { sqliteError } from '../errors';
import { sqliteCapabilitiesByVersion } from '../server-version';
import { SqliteContractSerializer } from '../sqlite-contract-serializer';
import { sqliteDatabaseCapabilitiesNotProvidedHook } from './database-capabilities';
import { diffSqliteSchema, sqliteContractToSchema } from './diff-database-schema';
import { createSqliteMigrationPlanner } from './planner';
import type { SqlitePlanTargetDetails } from './planner-target-details';
import { readSqliteOperations } from './read-operations';
import { createSqliteMigrationRunner } from './runner';
import { SqliteSchemaVerifier } from './sqlite-schema-verifier';

const prismaTablesSpace = contractSpaceFromJson<Contract<SqlStorage>>({
  spaceId: PRISMA_CONTRACT_SPACE_ID,
  contractJson,
  migrations: [
    {
      dirName: '20261201T1200_create_prisma_tables',
      metadata: createTablesMetadata,
      ops: createTablesOps,
    },
    {
      dirName: '20261214T1419_rename_unbound_namespace',
      metadata: renameUnboundNamespaceMetadata,
      ops: renameUnboundNamespaceOps,
    },
  ],
  headRef,
});

function isSqlContract(contract: Contract | null): contract is Contract<SqlStorage> | null {
  return contract === null || contract.storage instanceof SqlStorage;
}

/**
 * The SQLite control target, which checks the database against `capabilitiesByVersion` when it signs and when its runner applies a plan. Tests pass a table whose rows differ; every other caller uses the default descriptor.
 */
export function createSqliteControlTargetDescriptor(
  capabilitiesByVersion: CapabilitiesByVersion = sqliteCapabilitiesByVersion,
): SqlControlTargetDescriptor<'sqlite', SqlitePlanTargetDetails> {
  setFallbackTemporal(fallbackTemporal);
  return {
    ...sqliteTargetDescriptorMeta,
    contractSerializer: new SqliteContractSerializer(),
    contractSpace: prismaTablesSpace,
    schemaVerifier: new SqliteSchemaVerifier(),
    diffSchema(input) {
      return diffSqliteSchema(input);
    },
    classifySubjectGranularity: relationalNodeGranularity,
    classifyEntityKind: relationalNodeEntityKind,
    accessChangesOf: () => [],
    readOperations: readSqliteOperations,
    databaseCapabilitiesNotProvided:
      sqliteDatabaseCapabilitiesNotProvidedHook(capabilitiesByVersion),
    migrations: {
      createPlanner(adapter: SqlControlAdapter<'sqlite'>): MigrationPlanner<'sql', 'sqlite'> {
        return createSqliteMigrationPlanner(adapter);
      },
      createRunner(family) {
        return blindCast<
          MigrationRunner<'sql', 'sqlite'>,
          'the SQL runner takes SQL per-space options; the framework types them as the generic MigrationRunnerPerSpaceOptions'
        >(createSqliteMigrationRunner(family, capabilitiesByVersion));
      },
      contractToSchema(contract, frameworkComponents) {
        // The framework SPI types `contract` as the generic
        // `Contract | null`. Any contract reaching the sqlite
        // target descriptor is SQL-family by construction (the
        // family contract resolver would have refused to bind a
        // sqlite target otherwise); the `isSqlContract` predicate
        // encodes that invariant at runtime + narrows the generic
        // to `Contract<SqlStorage>` without a blind cast.
        if (!isSqlContract(contract)) {
          throw sqliteError(
            'CONTRACT.TARGET_MISMATCH',
            'sqliteControlTargetDescriptor.contractToSchema received a non-SQL contract; expected Contract<SqlStorage>',
          );
        }
        return sqliteContractToSchema(contract, sqlTypeLookupsOf(frameworkComponents));
      },
    },
    create(): ControlTargetInstance<'sql', 'sqlite'> {
      return {
        familyId: 'sql',
        targetId: 'sqlite',
      };
    },
    createPlanner(adapter: SqlControlAdapter<'sqlite'>) {
      return createSqliteMigrationPlanner(adapter);
    },
    createRunner(family) {
      return createSqliteMigrationRunner(family, capabilitiesByVersion);
    },
  };
}

const sqliteControlTargetDescriptor = createSqliteControlTargetDescriptor();

export default sqliteControlTargetDescriptor;
