import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { computeStorageHash } from '@internal/contract/hashing';
import { coreHash, crossRef, profileHash } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { MongoCollection, type MongoContract, MongoIndex } from '@internal/mongo-contract';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { bringPrismaContractSpaceUpToDate } from './mongo/prisma-collections';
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
      unbound: {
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
      unbound: {
        id: 'unbound' as const,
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
  requiredCapabilities: [],
  extensions: {},
  profileHash: profileHash('mongo-verify-test'),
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
}

describe('mongo db verify command (e2e)', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  let mongoUri: string;
  const dbName = 'verify_e2e_test';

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
      await bringPrismaContractSpaceUpToDate(db, client);
    });

    it('reports error when signature is missing', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'verify', '--json']);

      expect(run.exitCode).toBe(4);
      expect(run.presented?.data).toMatchObject({ outcome: 'signature-mismatch' });
      expect(run.presented?.diagnostics).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'CONTRACT.SIGNATURE_MISSING' })]),
      );
    });

    it('verifies matching signature and schema', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
        storageHash: testContract.storage.storageHash,
        profileHash: testContract.profileHash!,
      });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'verify', '--json']);

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({ mode: 'full', outcome: 'match' });
    });

    it('runs schema-only verification with matching schema', async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'verify', '--schema-only', '--json']);

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({
        mode: 'schema-only',
        outcome: 'match',
        strict: false,
      });
    });

    it('fails schema-only verification when index is missing', async () => {
      await db.createCollection('users');

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'verify', '--schema-only', '--json']);

      expect(run.exitCode).toBe(4);
      expect(run.presented?.data).toMatchObject({ outcome: 'schema-drift' });
    });

    it('reports a validator somebody added to a collection the contract gives none, and fails on it with --strict', async () => {
      const validator = { $expr: { $ne: ['$email', ''] } };
      await db.createCollection('users', { validator });
      await db.collection('users').createIndex({ email: 1 }, { unique: true });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'verify', '--schema-only']);
      expect(run.exitCode, run.stderr).toBe(0);
      expect(`${run.stdout}${run.stderr}`).toContain('users/validator');

      const strict = await runOnEngine(testSetup, ['db', 'verify', '--schema-only', '--strict']);
      expect(strict.exitCode).toBe(4);
      expect(`${strict.stdout}${strict.stderr}`).toContain('users/validator');

      const updated = await runOnEngine(testSetup, ['db', 'update']);
      expect(updated.exitCode, updated.stderr).toBe(0);
      const [info] = await db.listCollections({ name: 'users' }).toArray();
      expect(Reflect.get(Reflect.get(info ?? {}, 'options') ?? {}, 'validator')).toBeUndefined();
    });

    it('runs signature-only verification with matching signature', async () => {
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
        storageHash: testContract.storage.storageHash,
        profileHash: testContract.profileHash!,
      });

      const testSetup = setupTestDirectoryFromFixtures(
        createTempDir,
        'mongo-db-commands',
        'prisma.config.with-db.ts',
        { '{{MONGO_URI}}': mongoUri },
      );
      writeContractJson(testSetup.testDir, testContract);

      const run = await runOnEngine(testSetup, ['db', 'verify', '--signature-only', '--json']);

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({
        mode: 'signature-only',
        outcome: 'match',
      });
    });
  });
});
