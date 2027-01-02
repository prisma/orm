import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import { createIndex, dropCollection, renameCollection } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const START = 'start';
const DROPPED = 'dropped';
const RENAMED = 'renamed';
const INDEXED = 'indexed';

const RENAME = renameCollection('memos', 'notes');
const UNIQUE_CODE = createIndex('orders', [{ field: 'code', direction: 1 }], {
  name: 'code_unique',
  unique: true,
});

const destinationContract = contract(
  INDEXED,
  {},
  {
    notes: new MongoCollection({}),
    orders: new MongoCollection({
      indexes: [{ name: 'code_unique', keys: [{ field: 'code', direction: 1 }], unique: true }],
    }),
  },
);

describe('pending migrations, the first dropping a collection and the second renaming another to its name', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const dbName = 'recorded_collection_names';
  const { db, uri } = useStatementsDatabase(dbName);
  const adapter = new MongoControlAdapterImpl();
  let client: MongoClient;
  let driver: MongoControlDriver;

  beforeAll(async () => {
    client = new MongoClient(uri());
    await client.connect();
    driver = new MongoControlDriver(client.db(dbName), client);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
  });

  beforeEach(async () => {
    await db().collection('notes').insertOne({ text: 'old note' });
    await db()
      .collection('memos')
      .insertMany([{ text: 'memo 1' }, { text: 'memo 2' }]);
    await db()
      .collection('orders')
      .insertMany([{ code: 'same' }, { code: 'same' }]);
    await adapter.initSignature(driver, APP_SPACE_ID, { storageHash: START, profileHash: 'p1' });
  });

  /** Runs what is pending after the contract the database is recorded at, as `db migrate` does. */
  async function migrate(
    second: readonly AnyMongoMigrationOperation[],
    third: readonly AnyMongoMigrationOperation[],
  ): Promise<string> {
    const migrations = [
      { dirName: '001_drop', from: START, to: DROPPED, operations: [dropCollection('notes')] },
      { dirName: '002_rename', from: DROPPED, to: RENAMED, operations: second },
      { dirName: '003_index', from: RENAMED, to: INDEXED, operations: third },
    ];
    const recorded = (await adapter.readSignature(driver, APP_SPACE_ID))?.storageHash;
    const pending = migrations.slice(migrations.findIndex(({ from }) => from === recorded));
    const result = await new MongoMigrationRunner(adapter.createRunnerDependencies(driver)).execute(
      {
        plan: {
          targetId: 'mongo',
          origin: { storageHash: pending[0]?.from ?? '' },
          destination: { storageHash: INDEXED },
          operations: JSON.parse(serializeMongoOps(pending.flatMap((m) => m.operations))),
        },
        migrationEdges: pending.map(({ dirName, from, to, operations }) => ({
          dirName,
          migrationHash: `hash-${dirName}`,
          from,
          to,
          operationCount: operations.length,
        })),
        destinationContract,
        policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
        frameworkComponents: [],
        strictVerification: false,
      },
    );
    return result.ok ? 'ok' : result.failure.code;
  }

  async function database() {
    const texts = async (name: string) =>
      (await db().collection(name).find().sort({ text: 1 }).toArray()).map(({ text }) => text);
    return {
      notes: await texts('notes'),
      memos: await texts('memos'),
      orderIndexes: (await db().collection('orders').indexes()).map(({ name }) => name),
    };
  }

  const removeDuplicate = () =>
    db()
      .collection('orders')
      .updateOne({ code: 'same' }, { $set: { code: 'other' } });

  it.each([
    {
      stops: 'the third stops, once the second has renamed',
      second: [RENAME],
      third: [UNIQUE_CODE],
      stopped: { notes: ['memo 1', 'memo 2'], memos: [] },
    },
    {
      stops: 'the second stops after its rename',
      second: [RENAME, UNIQUE_CODE],
      third: [],
      stopped: { notes: ['memo 1', 'memo 2'], memos: [] },
    },
    {
      stops: 'the second stops before its rename',
      second: [UNIQUE_CODE, RENAME],
      third: [],
      stopped: { notes: [], memos: ['memo 1', 'memo 2'] },
    },
  ])(
    'keep every document when $stops and the command runs again',
    async ({ second, third, stopped }) => {
      expect({ outcome: await migrate(second, third), ...(await database()) }).toEqual({
        outcome: 'MIGRATION.EXECUTION_FAILED',
        ...stopped,
        orderIndexes: ['_id_'],
      });

      await removeDuplicate();

      expect({ outcome: await migrate(second, third), ...(await database()) }).toEqual({
        outcome: 'ok',
        notes: ['memo 1', 'memo 2'],
        memos: [],
        orderIndexes: ['_id_', 'code_unique'],
      });
    },
  );
});
