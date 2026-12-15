import mongoAdapterDescriptor, { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import mongoControlDriver, { MongoControlDriver } from '@internal/driver-mongo/control';
import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from './prisma-collections';

const controlAdapter = new MongoControlAdapterImpl();

const EXT_SPACE = 'cipherstash';

describe('MongoFamilyInstance per-space readSignature', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  const dbName = 'family_per_space_readsignature_test';

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(dbName);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    try {
      await client?.close();
      await replSet?.stop();
    } catch {
      // ignore
    }
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await db.dropDatabase();
    await createPrismaCollections(db);
  });

  function makeFamily() {
    return createMongoFamilyInstance(
      createControlStack({
        family: mongoFamilyDescriptor,
        target: mongoTargetDescriptor,
        adapter: mongoAdapterDescriptor,
      }),
    );
  }

  it('returns the signature doc for an extension space', async () => {
    await controlAdapter.initSignature(new MongoControlDriver(db, client), EXT_SPACE, {
      storageHash: 'ext-storage',
      profileHash: 'ext-profile',
    });

    const driver = await mongoControlDriver.create(replSet.getUri(dbName));
    try {
      const family = makeFamily();
      const signature = await family.readSignature({ driver, space: EXT_SPACE });
      expect(signature).not.toBeNull();
      expect(signature?.storageHash).toBe('ext-storage');
      expect(signature?.profileHash).toBe('ext-profile');
    } finally {
      await driver.close();
    }
  });

  it('returns null when no signature exists for the extension space', async () => {
    const driver = await mongoControlDriver.create(replSet.getUri(dbName));
    try {
      const family = makeFamily();
      const signature = await family.readSignature({ driver, space: EXT_SPACE });
      expect(signature).toBeNull();
    } finally {
      await driver.close();
    }
  });

  it('readAllSignatures returns one entry per space', async () => {
    await controlAdapter.initSignature(new MongoControlDriver(db, client), APP_SPACE_ID, {
      storageHash: 'app-storage',
      profileHash: 'app-profile',
    });
    await controlAdapter.initSignature(new MongoControlDriver(db, client), EXT_SPACE, {
      storageHash: 'ext-storage',
      profileHash: 'ext-profile',
    });

    const driver = await mongoControlDriver.create(replSet.getUri(dbName));
    try {
      const family = makeFamily();
      const signatures = await family.readAllSignatures({ driver });
      expect(signatures.size).toBe(2);
      expect(signatures.get(APP_SPACE_ID)?.storageHash).toBe('app-storage');
      expect(signatures.get(EXT_SPACE)?.storageHash).toBe('ext-storage');
    } finally {
      await driver.close();
    }
  });

  it('readAllSignatures returns empty map when no signatures written', async () => {
    const driver = await mongoControlDriver.create(replSet.getUri(dbName));
    try {
      const family = makeFamily();
      const signatures = await family.readAllSignatures({ driver });
      expect(signatures.size).toBe(0);
    } finally {
      await driver.close();
    }
  });
});
