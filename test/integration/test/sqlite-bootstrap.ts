import sqliteAdapterDescriptor from '@internal/adapter-sqlite/control';
import sqliteDriverDescriptor from '@internal/driver-sqlite/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import {
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import sqliteTargetDescriptor from '@internal/target-sqlite/control';

const familyInstance = sqlFamilyDescriptor.create(
  createControlStack({
    family: sqlFamilyDescriptor,
    target: sqliteTargetDescriptor,
    adapter: sqliteAdapterDescriptor,
    driver: sqliteDriverDescriptor,
    extensions: [],
  }),
);

type SqliteControlDriver = Awaited<ReturnType<typeof sqliteDriverDescriptor.create>>;

/** Creates Prisma's own tables as the commands do: by applying the SQLite target's `_prisma` contract space. A test that runs the migration runner or signs a database directly calls it first, since both refuse before the tables exist. */
export async function createSqlitePrismaTables(driver: SqliteControlDriver): Promise<void> {
  const contractSpace = sqliteTargetDescriptor.contractSpace;
  if (contractSpace === undefined) {
    throw new Error('the SQLite target descriptor carries no contract space');
  }
  const result = await applyInstalledContractSpace({
    spaceId: PRISMA_CONTRACT_SPACE_ID,
    contractSpace,
    driver,
    familyInstance,
    migrations: sqliteTargetDescriptor.migrations,
    frameworkComponents: [sqliteTargetDescriptor, sqliteAdapterDescriptor, sqliteDriverDescriptor],
  });
  if (!result.ok) {
    throw new Error(`${result.failure.code}: ${result.failure.message}`);
  }
}
