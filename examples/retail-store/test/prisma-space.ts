import {
  createMongoFamilyInstance,
  mongoFamilyDescriptor,
} from '@prisma/orm-family-mongo/family/control';
import { createControlStack, PRISMA_SPACE_ID } from '@prisma/orm-framework/components/control';
import mongoAdapterDescriptor from '@prisma/orm-target-mongo/adapter/control';
import mongoControlDriver from '@prisma/orm-target-mongo/driver/control';
import { mongoTargetDescriptor } from '@prisma/orm-target-mongo/target/control';
import { applyInstalledContractSpace } from '@prisma/orm-toolchain/migration-tools/spaces';

/**
 * Applies the target's `_prisma` contract space, which creates the collections Prisma keeps its own records in, as `db migrate` does before it runs the migration runner. A test that runs the runner directly does this first.
 */
export async function bringPrismaSpaceUpToDate(url: string): Promise<void> {
  const contractSpace = mongoTargetDescriptor.contractSpace;
  if (contractSpace === undefined) throw new Error('The MongoDB target carries no Prisma space');
  const driver = await mongoControlDriver.create(url);
  try {
    const applied = await applyInstalledContractSpace({
      spaceId: PRISMA_SPACE_ID,
      contractSpace,
      driver,
      familyInstance: createMongoFamilyInstance(
        createControlStack({
          family: mongoFamilyDescriptor,
          target: mongoTargetDescriptor,
          adapter: mongoAdapterDescriptor,
        }),
      ),
      migrations: mongoTargetDescriptor.migrations,
      frameworkComponents: [],
    });
    if (!applied.ok) throw applied.failure;
  } finally {
    await driver.close();
  }
}
