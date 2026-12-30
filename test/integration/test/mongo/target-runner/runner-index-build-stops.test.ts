import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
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

  function run(
    using: MongoClient,
    override: (
      dependencies: MongoRunnerDependencies,
    ) => Partial<MongoRunnerDependencies> = () => ({}),
  ) {
    const dependencies = adapter.createRunnerDependencies(
      new MongoControlDriver(using.db(DB_NAME), using),
    );
    return new MongoMigrationRunner({ ...dependencies, ...override(dependencies) }).execute({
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
  }

  const hangIndexBuilds = (mode: 'alwaysOn' | 'off') =>
    client.db('admin').command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });

  /** Whether the server lists the index as one it still builds; undefined while it lists none. */
  async function building(): Promise<boolean | undefined> {
    const { cursor } = await db.command({ listIndexes: 'users', includeBuildUUIDs: true });
    const listed: readonly { name?: string; buildUUID?: unknown; spec?: { name: string } }[] =
      cursor.firstBatch;
    const index = listed.find((entry) => (entry.spec?.name ?? entry.name) === INDEX);
    return index === undefined ? undefined : index.buildUUID !== undefined;
  }

  const waitUntil = (expected: boolean) =>
    vi.waitFor(
      async () => {
        if ((await building()) !== expected) throw new Error(`building is not ${expected}`);
      },
      { timeout: timeouts.databaseOperation },
    );

  /** Whether the server was still building the index when the second run moved the signature. */
  let signedWhileBuilding: boolean | undefined;

  beforeAll(async () => {
    const killed = new MongoClient(replSet.getUri());
    await killed.connect();
    await hangIndexBuilds('alwaysOn');
    const first = run(killed).catch(() => undefined);
    try {
      await waitUntil(true);
      await killed.close(true);
      await first;

      let endWait = () => {};
      const signedOrWaiting = new Promise<void>((resolve) => {
        endWait = resolve;
      });
      let inspections = 0;
      const second = run(client, ({ inspectionExecutor, prismaCollectionOps }) => ({
        inspectionExecutor: {
          listCollections: (command) => inspectionExecutor.listCollections(command),
          listIndexes: (command) => {
            inspections += 1;
            if (inspections > 1) endWait();
            return inspectionExecutor.listIndexes(command);
          },
        },
        prismaCollectionOps: {
          ...prismaCollectionOps,
          updateSignature: async (...args) => {
            signedWhileBuilding = await building();
            endWait();
            return prismaCollectionOps.updateSignature(...args);
          },
        },
      })).catch(() => undefined);
      await Promise.race([signedOrWaiting, second]);
      await hangIndexBuilds('off');
      await waitUntil(false);
      await second;
    } finally {
      await hangIndexBuilds('off');
    }
  }, timeouts.spinUpMongoMemoryServer);

  // The runner takes an index that MongoDB is still building as done. Once it waits for the build, this passes.
  it.fails('is not recorded by the next run while the build goes on', () => {
    expect(signedWhileBuilding).not.toBe(true);
  });
});
