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

const RENAME = renameCollection('memos', 'notes');
const UNIQUE_CODE = createIndex('orders', [{ field: 'code', direction: 1 }], {
  name: 'code_unique',
  unique: true,
});

const destinationContract = contract(
  RENAMED,
  {},
  {
    notes: new MongoCollection({}),
    orders: new MongoCollection({
      indexes: [{ name: 'code_unique', keys: [{ field: 'code', direction: 1 }], unique: true }],
    }),
  },
);

describe('two pending migrations, the first dropping a collection and the second renaming another to its name', {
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
  async function run(second: readonly AnyMongoMigrationOperation[]) {
    const migrations = [
      { dirName: '001_drop', from: START, to: DROPPED, operations: [dropCollection('notes')] },
      { dirName: '002_rename', from: DROPPED, to: RENAMED, operations: second },
    ];
    const recorded = (await adapter.readSignature(driver, APP_SPACE_ID))?.storageHash;
    const pending = migrations.slice(migrations.findIndex(({ from }) => from === recorded));
    return new MongoMigrationRunner(adapter.createRunnerDependencies(driver)).execute({
      plan: {
        targetId: 'mongo',
        origin: { storageHash: pending[0]?.from ?? '' },
        destination: { storageHash: RENAMED },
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
    });
  }

  async function migrate(second: readonly AnyMongoMigrationOperation[]): Promise<string> {
    const result = await run(second);
    return result.ok ? 'ok' : result.failure.code;
  }

  /** Runs both migrations until the index stops the second, and leaves the records as 8.0.1 did: the signature unmoved, and no ledger entry. */
  async function stopAs801Did(second: readonly AnyMongoMigrationOperation[]): Promise<void> {
    expect(await migrate(second)).toBe('MIGRATION.EXECUTION_FAILED');
    await moveSignature(DROPPED, START);
    await db().collection('prisma_ledger').deleteMany({});
    await removeDuplicate();
  }

  const moveSignature = (from: string, to: string) =>
    adapter.updateSignature(
      driver,
      APP_SPACE_ID,
      { storageHash: from },
      { storageHash: to, profileHash: 'p1' },
    );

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
      stops: 'after the rename',
      second: [RENAME, UNIQUE_CODE],
      stopped: { notes: ['memo 1', 'memo 2'], memos: [] },
    },
    {
      stops: 'before the rename',
      second: [UNIQUE_CODE, RENAME],
      stopped: { notes: [], memos: ['memo 1', 'memo 2'] },
    },
  ])(
    'keep every document when the second stops $stops and runs again',
    async ({ second, stopped }) => {
      expect({ outcome: await migrate(second), ...(await database()) }).toEqual({
        outcome: 'MIGRATION.EXECUTION_FAILED',
        ...stopped,
        orderIndexes: ['_id_'],
      });

      await removeDuplicate();

      expect({ outcome: await migrate(second), ...(await database()) }).toEqual({
        outcome: 'ok',
        notes: ['memo 1', 'memo 2'],
        memos: [],
        orderIndexes: ['_id_', 'code_unique'],
      });
    },
  );

  describe('on a database that 8.0.1 stopped after the rename', () => {
    const second = [RENAME, UNIQUE_CODE];

    it('stop before the drop, and finish once the signature is corrected', async () => {
      await stopAs801Did(second);
      const before = await database();

      const { code, message, why, meta } = (await run(second)).assertNotOk();

      expect({ code, message, meta }).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Nothing was dropped: migration "001_drop" would drop collection notes, which may hold the documents of collection memos',
        meta: {
          databaseUnchanged: true,
          droppedCollection: 'notes',
          renamedCollection: 'memos',
          droppingMigration: '001_drop',
          renamingMigration: '002_rename',
        },
      });
      expect(why).toContain('"mongo-recorded-migrations" in the upgrade instructions');
      expect(why).not.toContain('edit its migration.ts');
      expect(why).toContain(
        'Only if you have looked at notes and it does not hold the documents that were in memos:',
      );
      expect(await database()).toEqual(before);

      await moveSignature(START, DROPPED);

      expect({ outcome: await migrate(second), ...(await database()) }).toEqual({
        outcome: 'ok',
        notes: ['memo 1', 'memo 2'],
        memos: [],
        orderIndexes: ['_id_', 'code_unique'],
      });
    });

    it('stop before the drop when a third collection has taken the freed name', async () => {
      const chain = [RENAME, renameCollection('drafts', 'memos'), UNIQUE_CODE];
      await db().collection('drafts').insertOne({ text: 'draft' });
      await stopAs801Did(chain);
      const before = await database();
      expect(before).toMatchObject({ notes: ['memo 1', 'memo 2'], memos: ['draft'] });

      const { message } = (await run(chain)).assertNotOk();

      expect(message).toMatch(/^Nothing was dropped: /);
      expect(await database()).toEqual(before);
    });

    it('stop and point to a backup when a second run has dropped the documents', async () => {
      await stopAs801Did(second);
      await db().dropCollection('notes');

      const { message, why } = (await run(second)).assertNotOk();

      expect(message).toBe(
        'Nothing was dropped: collections memos and notes are both missing, and their documents may be gone',
      );
      expect(why).toContain('Look for memos in a backup');
    });
  });
});
