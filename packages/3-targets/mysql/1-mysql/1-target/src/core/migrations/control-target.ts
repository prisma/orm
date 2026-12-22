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
import { SqlStorage } from '@internal/sql-contract/types';
import {
  relationalNodeEntityKind,
  relationalNodeGranularity,
  SqlSchemaIR,
} from '@internal/sql-schema-ir/types';
import { setFallbackTemporal } from '@internal/type-implementations/temporal';
import { blindCast } from '@internal/utils/casts';
import { Temporal as fallbackTemporal } from 'temporal-polyfill/full/implementation';
import createTablesMetadata from '../../../migrations/20261201T1800_create_prisma_tables/migration.json' with {
  type: 'json',
};
import createTablesOps from '../../../migrations/20261201T1800_create_prisma_tables/ops.json' with {
  type: 'json',
};
import headRef from '../../../migrations/refs/head.json' with { type: 'json' };
import contractJson from '../../contract.json' with { type: 'json' };
import { mysqlTargetDescriptorMeta } from '../descriptor-meta';
import { mysqlError } from '../errors';
import { MysqlContractSerializer } from '../mysql-contract-serializer';
import {
  type MysqlDatabaseVersions,
  mysqlDatabaseCapabilitiesNotProvided,
  mysqlDatabaseVersions,
} from './database-capabilities';
import { diffMysqlSchema, mysqlContractToSchema } from './diff-database-schema';
import { MysqlSchemaVerifier } from './mysql-schema-verifier';
import { createMysqlMigrationPlanner } from './planner';
import type { MysqlPlanTargetDetails } from './planner-target-details';
import { readMysqlOperations } from './read-operations';
import { createMysqlMigrationRunner } from './runner';

/** The contract space of Prisma's own tables, which MySQL's and MariaDB's descriptors both carry: MariaDB stores them in the same tables, created by the same statements. */
const prismaTablesSpace = contractSpaceFromJson<Contract<SqlStorage>>({
  spaceId: PRISMA_CONTRACT_SPACE_ID,
  contractJson,
  migrations: [
    {
      dirName: '20261201T1800_create_prisma_tables',
      metadata: createTablesMetadata,
      ops: createTablesOps,
    },
  ],
  headRef,
});

function isSqlContract(contract: Contract | null): contract is Contract<SqlStorage> | null {
  return contract === null || contract.storage instanceof SqlStorage;
}

/** The keys of the control target that MySQL builds itself, which a target that extends MySQL does not supply. */
type ControlTargetKeysMysqlBuilds =
  | 'contractSerializer'
  | 'contractSpace'
  | 'schemaVerifier'
  | 'diffSchema'
  | 'classifySubjectGranularity'
  | 'classifyEntityKind'
  | 'accessChangesOf'
  | 'readOperations'
  | 'databaseCapabilitiesNotProvided'
  | 'migrations'
  | 'create'
  | 'createPlanner'
  | 'createRunner';

export interface MysqlControlTargetOptions<TargetId extends string> {
  readonly descriptorMeta: Omit<
    SqlControlTargetDescriptor<TargetId, MysqlPlanTargetDetails>,
    ControlTargetKeysMysqlBuilds
  >;
  /** The database's name and table of versions that signing and the runner check the database against; MySQL's by default. */
  readonly versions?: MysqlDatabaseVersions;
}

/** The control target of MySQL, or of a target that extends it, which reuses MySQL's planner, runner, schema verifier and contract serializer under its own target id. */
export function createMysqlControlTargetDescriptor<TargetId extends string = 'mysql'>(
  options: MysqlControlTargetOptions<TargetId>,
): SqlControlTargetDescriptor<TargetId, MysqlPlanTargetDetails> {
  setFallbackTemporal(fallbackTemporal);
  const { descriptorMeta, versions = mysqlDatabaseVersions } = options;
  const migrationTarget = { targetId: descriptorMeta.targetId };
  return {
    ...descriptorMeta,
    contractSerializer: new MysqlContractSerializer(),
    contractSpace: prismaTablesSpace,
    schemaVerifier: new MysqlSchemaVerifier(),
    diffSchema: diffMysqlSchema,
    classifySubjectGranularity: relationalNodeGranularity,
    classifyEntityKind: relationalNodeEntityKind,
    accessChangesOf: () => [],
    readOperations: readMysqlOperations,
    databaseCapabilitiesNotProvided({ contract, schema }) {
      return mysqlDatabaseCapabilitiesNotProvided({
        versions,
        required: contract.requiredCapabilities,
        versionText: schema instanceof SqlSchemaIR ? schema.databaseVersionText : undefined,
      });
    },
    migrations: {
      createPlanner(adapter: SqlControlAdapter<TargetId>): MigrationPlanner<'sql', TargetId> {
        return createMysqlMigrationPlanner(adapter, migrationTarget);
      },
      createRunner(family) {
        return blindCast<
          MigrationRunner<'sql', TargetId>,
          'the SQL runner takes SQL per-space options; the framework types them as the generic MigrationRunnerPerSpaceOptions'
        >(createMysqlMigrationRunner(family, versions));
      },
      contractToSchema(contract, frameworkComponents) {
        if (!isSqlContract(contract)) {
          throw mysqlError(
            'CONTRACT.TARGET_MISMATCH',
            'The MySQL or MariaDB control target received a contract that is not a SQL contract.',
          );
        }
        return mysqlContractToSchema(contract, sqlTypeLookupsOf(frameworkComponents));
      },
    },
    create(): ControlTargetInstance<'sql', TargetId> {
      return { familyId: 'sql', targetId: descriptorMeta.targetId };
    },
    createPlanner(adapter: SqlControlAdapter<TargetId>) {
      return createMysqlMigrationPlanner(adapter, migrationTarget);
    },
    createRunner(family) {
      return createMysqlMigrationRunner(family, versions);
    },
  };
}

const mysqlControlTargetDescriptor = createMysqlControlTargetDescriptor({
  descriptorMeta: mysqlTargetDescriptorMeta,
});

export default mysqlControlTargetDescriptor;
