import mongoAdapterDescriptor from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import {
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import type { Db, Document, MongoClient } from 'mongodb';

interface ValidatorStep {
  readonly command: {
    readonly kind: string;
    readonly collection: string;
    readonly validator: Document;
    readonly validationLevel: 'strict';
    readonly validationAction: 'error';
  };
}

/**
 * Creates Prisma's own collections with the validators the migrations of the Prisma contract space give them, for a test that runs the migration runner or signs a database directly, as the commands do only after they have applied that space.
 */
export async function createPrismaCollections(db: Db): Promise<void> {
  const migrations = mongoTargetDescriptor.contractSpace?.migrations ?? [];
  for (const op of migrations.flatMap(({ ops }) => ops)) {
    const [step] = (op as { readonly execute?: readonly ValidatorStep[] }).execute ?? [];
    if (step === undefined) continue;
    const { kind, collection, validator, validationLevel, validationAction } = step.command;
    if (kind === 'createCollection') {
      await db.createCollection(collection, { validator, validationLevel, validationAction });
    }
    if (kind === 'collMod') {
      await db.command({ collMod: collection, validator, validationLevel, validationAction });
    }
  }
}

/**
 * Brings the Prisma contract space up to date as the commands do before anything else: creates Prisma's own collections and signs the `_prisma` space. A test whose database a command later reads as a whole, such as `db verify`, needs the space's signature, which `createPrismaCollections` does not write.
 */
export async function bringPrismaContractSpaceUpToDate(db: Db, client: MongoClient): Promise<void> {
  const contractSpace = mongoTargetDescriptor.contractSpace;
  if (contractSpace === undefined) throw new Error('the MongoDB target carries no contract space');
  const applied = await applyInstalledContractSpace({
    spaceId: PRISMA_CONTRACT_SPACE_ID,
    contractSpace,
    driver: new MongoControlDriver(db, client),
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
  if (!applied.ok)
    throw new Error(`Prisma contract space apply failed: ${JSON.stringify(applied.failure)}`);
}
