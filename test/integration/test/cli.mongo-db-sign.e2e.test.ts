import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { computeProfileHash, computeStorageHash } from '@internal/contract/hashing';
import { coreHash, crossRef, profileHash } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { MongoCollection, type MongoContract, MongoIndex } from '@internal/mongo-contract';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { runOnEngine, setupTestDirectoryFromFixtures, withTempDir } from './utils/cli-test-helpers';

const controlAdapter = new MongoControlAdapterImpl();

/** The contract with the storage hash its storage gives, as `contract emit` writes it. */
function withItsStorageHash(contract: MongoContract): MongoContract {
  const written = new MongoContractSerializer().serializeContract(contract) as {
    readonly storage: Record<string, unknown>;
  };
  const { storageHash: _placeholder, ...storage } = written.storage;
  const storageHash = computeStorageHash({ storage, normalizeStorage: normalizeMongoStorage });
  return { ...contract, storage: { ...contract.storage, storageHash: coreHash(storageHash) } };
}

const testContract: MongoContract = withItsStorageHash({
  target: 'mongo',
  targetFamily: 'mongo',
  roots: { users: crossRef('User') },
  domain: {
    namespaces: {
      __unbound__: {
        models: {
          User: {
            fields: {
              _id: {
                nullable: false,
                many: false,
                type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
              },
              email: {
                nullable: false,
                many: false,
                type: { kind: 'scalar', codecId: 'mongo/string@1' },
              },
            },
            relations: {},
            storage: {
              collection: 'users',
              fields: { _id: { field: '_id' }, email: { field: 'email' } },
            },
          },
        },
      },
    },
  },
  storage: {
    namespaces: {
      __unbound__: {
        id: '__unbound__' as const,
        kind: 'mongo-namespace' as const,
        entries: {
          collection: {
            users: new MongoCollection({
              indexes: [
                new MongoIndex({
                  name: 'email_1',
                  keys: [{ field: 'email', direction: 1 as const }],
                  unique: true,
                }),
              ],
            }),
          },
        },
      },
    },
    storageHash: coreHash(''),
  },
  requiredCapabilities: {},
  extensions: {},
  profileHash: profileHash(computeProfileHash({ requiredCapabilities: {} })),
  meta: {},
});

function writeContractJson(testDir: string, contract: MongoContract): void {
  const outputDir = resolve(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(
    resolve(outputDir, 'contract.json'),
    JSON.stringify(new MongoContractSerializer().serializeContract(contract), null, 2),
    'utf-8',
  );
  writeFileSync(resolve(outputDir, 'contract.d.ts'), 'export type Contract = unknown;\n', 'utf-8');
}

function dbRefHash(testDir: string): string | undefined {
  const pointerPath = resolve(testDir, 'migrations', 'app', 'refs', 'db.json');
  if (!existsSync(pointerPath)) return undefined;
  return (JSON.parse(readFileSync(pointerPath, 'utf-8')) as { hash: string }).hash;
}

describe('mongo db sign command (e2e)', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  let mongoUri: string;
  const dbName = 'sign_e2e_test';

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger', dbName },
    });
    const baseUri = replSet.getUri();
    const url = new URL(baseUri);
    url.pathname = `/${dbName}`;
    mongoUri = url.toString();
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(dbName);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    try {
      await client?.close();
      await replSet?.stop();
    } catch {
      // ignore cleanup errors
    }
  }, timeouts.spinUpMongoMemoryServer);

  withTempDir(({ createTempDir }) => {
    beforeEach(async () => {
      await db.dropDatabase();
    });

    it('creates signature when schema matches', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'sign', '--json']);

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({
        ok: true,
        summary: 'Database signed',
        spaces: [{ space: 'app', status: 'created' }],
      });

      const signature = await controlAdapter.readSignature(
        new MongoControlDriver(db, client),
        'app',
      );
      expect(signature).not.toBeNull();
      expect(signature!.storageHash).toBe(testContract.storage.storageHash);
      expect(dbRefHash(testSetup.testDir)).toBe(testContract.storage.storageHash);
    });

    it('re-sign is idempotent', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const firstSign = await runOnEngine(testSetup, ['db', 'sign', '--json']);
      expect(firstSign.exitCode).toBe(0);

      const secondSign = await runOnEngine(testSetup, ['db', 'sign', '--json']);

      expect(secondSign.exitCode).toBe(0);
      expect(secondSign.presented?.data).toMatchObject({
        ok: true,
        summary: 'Database signed',
        spaces: [{ space: 'app', status: 'unchanged' }],
      });
    });

    it('updates the signature when the contract lists other capabilities', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const firstSign = await runOnEngine(testSetup, ['db', 'sign', '--json']);
      expect(firstSign.exitCode).toBe(0);

      const requiredCapabilities = { db: { transactions: true } };
      const updatedContract: MongoContract = {
        ...testContract,
        requiredCapabilities,
        profileHash: profileHash(computeProfileHash({ requiredCapabilities })),
      };
      expect(updatedContract.profileHash).not.toBe(testContract.profileHash);
      writeContractJson(testSetup.testDir, updatedContract);

      const secondSign = await runOnEngine(testSetup, ['db', 'sign', '--json']);

      expect(secondSign.exitCode).toBe(0);
      expect(secondSign.presented?.data).toMatchObject({
        ok: true,
        summary: 'Database signed',
        spaces: [{ space: 'app', status: 'updated' }],
      });

      const signature = await controlAdapter.readSignature(
        new MongoControlDriver(db, client),
        'app',
      );
      expect(signature).toMatchObject({
        storageHash: updatedContract.storage.storageHash,
        profileHash: updatedContract.profileHash,
      });
    });
  });
});
