import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { MongoCollection } from '@internal/mongo-contract';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import { createIndex } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';
import { contract } from './runner-statements-fixtures';

const DB_NAME = 'index_build_stops';
const START = 'start';
const INDEXED = 'indexed';
const INDEX = 'name_1';

const operations = [createIndex('users', [{ field: 'name', direction: 1 }], { name: INDEX })];
const destinationContract = contract(
  INDEXED,
  {},
  {
    users: new MongoCollection({
      indexes: [{ name: INDEX, keys: [{ field: 'name', direction: 1 }] }],
    }),
  },
);

describe('a run killed while MongoDB builds an index', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const adapter = new MongoControlAdapterImpl();
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [{ args: ['--setParameter', 'enableTestCommands=1'] }],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(DB_NAME);
    await createPrismaCollections(db);
    await db.collection('users').insertMany([{ name: 'ada' }, { name: 'grace' }]);
    await adapter.initSignature(new MongoControlDriver(db, client), 'app', {
      storageHash: START,
      profileHash: 'p1',
    });
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  const run = (using: MongoClient) =>
    new MongoMigrationRunner(
      adapter.createRunnerDependencies(new MongoControlDriver(using.db(DB_NAME), using)),
    ).execute({
      plan: {
        targetId: 'mongo',
        origin: { storageHash: START },
        destination: { storageHash: INDEXED },
        operations: JSON.parse(serializeMongoOps(operations)),
      },
      migrationEdges: [
        { dirName: '001_index', migrationHash: 'h1', from: START, to: INDEXED, operationCount: 1 },
      ],
      destinationContract,
      policy: { allowedOperationClasses: ['additive'] },
      frameworkComponents: [],
      strictVerification: false,
    });

  const hangIndexBuilds = (mode: 'alwaysOn' | 'off') =>
    client.db('admin').command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });

  const signedAt = async () =>
    (await adapter.readSignature(new MongoControlDriver(db, client), 'app'))?.storageHash;

  /** The contract the database is signed at after a second run met the unfinished index. */
  let whileBuilding: string | undefined;

  beforeAll(async () => {
    const killed = new MongoClient(replSet.getUri());
    await killed.connect();
    await hangIndexBuilds('alwaysOn');
    const first = run(killed).catch(() => undefined);
    let second: ReturnType<typeof run> | undefined;
    try {
      await vi.waitFor(
        async () => {
          const indexes = await db.collection('users').listIndexes().toArray();
          if (indexes.length !== 2) throw new Error('MongoDB does not list the index yet');
        },
        { timeout: timeouts.databaseOperation },
      );
      await killed.close(true);
      await first;
      second = run(client);
      await Promise.race([
        second,
        new Promise<void>((resolve) => {
          setTimeout(resolve, 2000);
        }),
      ]);
      whileBuilding = await signedAt();
    } finally {
      await hangIndexBuilds('off');
      await second?.catch(() => undefined);
    }
  }, timeouts.spinUpMongoMemoryServer);

  // TML-4483: the runner takes an index that MongoDB is still building as done. Its fix makes this pass.
  it.fails('is not recorded by the next run while the build goes on', () => {
    expect(whileBuilding).toBe(START);
  });
});
