import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { AggregateCommand, MongoMergeStage } from '@internal/mongo-query-ast/execution';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import {
  createIndex,
  dataTransform,
  dropCollection,
  rawAggregate,
  renameCollection,
  setValidation,
} from '@internal/target-mongo/migration';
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
  async function run(second: readonly AnyMongoMigrationOperation[], joined = false) {
    const separate = [
      { dirName: '001_drop', from: START, to: DROPPED, operations: [dropCollection('notes')] },
      { dirName: '002_rename', from: DROPPED, to: RENAMED, operations: second },
    ];
    const migrations = joined
      ? [
          {
            dirName: '001_both',
            from: START,
            to: RENAMED,
            operations: separate.flatMap(({ operations }) => operations),
          },
        ]
      : separate;
    const recorded = (await adapter.readSignature(driver, APP_SPACE_ID))?.storageHash;
    const pending = migrations.slice(migrations.findIndex(({ from }) => from === recorded));
    return apply(pending, destinationContract);
  }

  async function apply(
    pending: readonly {
      readonly dirName: string;
      readonly from: string;
      readonly to: string;
      readonly operations: readonly AnyMongoMigrationOperation[];
    }[],
    destinationContract: MongoContract,
  ) {
    return new MongoMigrationRunner(adapter.createRunnerDependencies(driver)).execute({
      plan: {
        targetId: 'mongo',
        origin: { storageHash: pending[0]?.from ?? '' },
        destination: { storageHash: pending.at(-1)?.to ?? '' },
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
      policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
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

      const { code, message, meta, nextActions } = (await run(second)).assertNotOk();

      expect({ code, message, meta }).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Nothing was dropped in this contract space: migration "001_drop" would drop collection notes, which may hold the documents of collection memos',
        meta: {
          databaseUnchanged: true,
          droppedCollection: 'notes',
          renamedCollection: 'memos',
          droppingMigration: '001_drop',
          renamingMigration: '002_rename',
        },
      });
      expect(nextActions?.map(({ label }) => label)).toEqual([
        expect.stringMatching(
          /^Look at what notes holds, .*\. Until db migrate has finished, run neither db sign, except as the upgrade instructions say, .* nor db update, which can drop notes$/,
        ),
        expect.stringContaining('follow "mongo-recorded-migrations" in the upgrade instructions'),
        expect.stringMatching(
          /^If db migrate of Prisma 8\.0\.1 ever stopped on this database, follow/,
        ),
        expect.stringMatching(/^Only if notes does not hold .*, don't rename notes, and follow/),
        expect.stringMatching(/^Only if notes does not hold .*: stop the application's writes to/),
        expect.stringMatching(/, and only once the writes are stopped: rename notes to an unused/),
        expect.stringMatching(/ the writes are still stopped: restore memos, or create it empty/),
        expect.stringMatching(/: see that notes does not exist, and run the command again, /),
        expect.stringMatching(/, and only once that run has finished: copy the documents that/),
      ]);
      expect(await database()).toEqual(before);

      await moveSignature(START, DROPPED);

      expect({ outcome: await migrate(second), ...(await database()) }).toEqual({
        outcome: 'ok',
        notes: ['memo 1', 'memo 2'],
        memos: [],
        orderIndexes: ['_id_', 'code_unique'],
      });
    });

    it.each([
      ['raw', rawAggregate('memos', [{ $merge: { into: { db: 'archive', coll: 'memos' } } }])],
      [
        'typed',
        {
          ...rawAggregate('memos', []),
          command: new AggregateCommand('memos', [
            new MongoMergeStage({ into: { db: 'archive', coll: 'memos' } }),
          ]),
        },
      ],
    ])(
      'stop before the drop when a %s copy keeps the name in another database',
      async (_name, copy) => {
        const withCopy = [dataTransform('archive', { run: () => copy }), RENAME, UNIQUE_CODE];
        await stopAs801Did(withCopy);

        expect(await migrate(withCopy)).toBe('MIGRATION.PRECHECK_FAILED');
        expect((await database()).notes).toEqual(['memo 1', 'memo 2']);
      },
    );

    describe('and whose old application has written to the old name since', () => {
      const VALIDATOR = { $jsonSchema: { bsonType: 'object', required: ['text'] } };
      const newMemo = () => db().collection('memos').insertOne({ text: 'late memo' });

      beforeEach(async () => {
        await db().command({ collMod: 'notes', validator: VALIDATOR });
        await db().command({ collMod: 'memos', validator: VALIDATOR });
      });

      it.each([
        { case: 'the second only renames', operations: second },
        {
          case: 'the second also changes the validator',
          operations: [...second, setValidation('notes', { bsonType: 'object' })],
        },
      ])('stop before the drop, and finish once corrected, when $case', async ({ operations }) => {
        await stopAs801Did(operations);
        await newMemo();
        const before = await database();

        const { message, why } = (await run(operations)).assertNotOk();

        expect(message).toMatch(/^Nothing was dropped in this contract space: /);
        expect(why).toMatch(/^notes holds 2 documents, and memos holds 1 document\. /);
        expect(why).toContain('memos looks as if MongoDB made it for a write');
        expect(await database()).toEqual(before);

        await db().collection('notes').insertOne({ text: 'late memo' });
        await db().collection('memos').rename('set_aside');
        await moveSignature(START, DROPPED);

        expect({ outcome: await migrate(operations), ...(await database()) }).toEqual({
          outcome: 'ok',
          notes: ['late memo', 'memo 1', 'memo 2'],
          memos: [],
          orderIndexes: ['_id_', 'code_unique'],
        });
      });

      it('let a healthy first run go through', async () => {
        await removeDuplicate();

        expect(await migrate(second)).toBe('ok');
      });

      it('go on without a loss when the collection to drop is renamed instead', async () => {
        await stopAs801Did(second);
        await newMemo();

        await db().collection('notes').rename('set_aside');

        expect({ outcome: await migrate(second), ...(await database()) }).toMatchObject({
          outcome: 'ok',
          notes: ['late memo'],
        });
        expect(await db().collection('set_aside').countDocuments()).toBe(2);
      });
    });

    it('stop before the drop when a third collection has taken the freed name', async () => {
      const chain = [RENAME, renameCollection('drafts', 'memos'), UNIQUE_CODE];
      await db().collection('drafts').insertOne({ text: 'draft' });
      await stopAs801Did(chain);
      const before = await database();
      expect(before).toMatchObject({ notes: ['memo 1', 'memo 2'], memos: ['draft'] });

      const { message } = (await run(chain)).assertNotOk();

      expect(message).toMatch(/^Nothing was dropped in this contract space: /);
      expect(await database()).toEqual(before);
    });

    it('stop and point to a backup when a second run has dropped the documents', async () => {
      await stopAs801Did(second);
      await db().dropCollection('notes');

      const { message, nextActions } = (await run(second)).assertNotOk();

      expect(message).toBe(
        'Nothing was dropped in this contract space: collections memos and notes are both missing, and their documents may be gone',
      );
      expect(nextActions?.[0]?.label).toMatch(/^Look for memos in a backup/);
    });
  });

  describe('when the collection to drop does not hold the documents of the missing one', () => {
    const VALIDATOR = { $jsonSchema: { bsonType: 'object', required: ['text'] } };
    const second = [RENAME, UNIQUE_CODE];
    const insert = (collection: string, text: string) =>
      db().collection(collection).insertOne({ text });

    beforeEach(async () => {
      await removeDuplicate();
      await db().command({ collMod: 'notes', validator: VALIDATOR });
      await db().collection('memos').drop();
      expect((await run(second)).assertNotOk().message).toMatch(/^Nothing was dropped /);
    });

    /** What the last steps say: run again once `notes` does not exist, and copy back what is needed. */
    async function finish(aside: readonly string[]): Promise<void> {
      expect(await db().listCollections({ name: 'notes' }).toArray()).toEqual([]);
      expect(await migrate(second)).toBe('ok');
      for (const name of aside) {
        await db()
          .collection('notes')
          .insertMany(await db().collection(name).find().toArray());
      }
    }

    it('finish with the missing one created empty, once the other has an unused name', async () => {
      await db().collection('notes').rename('set_aside');
      await db().createCollection('memos', { validator: VALIDATOR });

      await finish(['set_aside']);

      expect((await database()).notes).toEqual(['old note']);
    });

    it('stop again while both are there and the missing one was created without a validator', async () => {
      await db().createCollection('memos');

      expect((await run(second)).assertNotOk().why).toContain('looks as if MongoDB made it');
    });

    it('keep a document that was written to the missing one before the writes were stopped', async () => {
      await insert('memos', 'late memo');
      await db().collection('notes').rename('set_aside');
      await db().command({ collMod: 'memos', validator: VALIDATOR });

      await finish(['set_aside']);

      expect((await database()).notes).toEqual(['late memo', 'old note']);
    });

    it('keep a document that was written to the other one after it was renamed', async () => {
      await db().collection('notes').rename('set_aside');
      await db().createCollection('memos', { validator: VALIDATOR });
      await insert('notes', 'late note');

      await db().collection('notes').rename('set_aside_too');
      await finish(['set_aside', 'set_aside_too']);

      expect((await database()).notes).toEqual(['late note', 'old note']);
    });
  });

  it('finish when a copy that names their own database makes the collection to rename', async () => {
    await db().collection('memos').drop();
    await db().collection('orders').deleteMany({});
    await db().collection('drafts').insertOne({ text: 'draft' });
    const into = { db: dbName, coll: 'memos' };
    const copy = dataTransform('copy', {
      run: () => rawAggregate('drafts', [{ $merge: { into } }]),
    });

    expect(await migrate([copy, RENAME, UNIQUE_CODE])).toBe('ok');
    expect((await database()).notes).toEqual(['draft']);
  });

  it('stop before the drop when one migration does both, and finish once it is renamed back', async () => {
    const second = [RENAME, UNIQUE_CODE];
    const validator = { $jsonSchema: { bsonType: 'object' } };
    await db().command({ collMod: 'memos', validator });
    (await run(second, true)).assertNotOk();
    await removeDuplicate();
    await db().collection('memos').insertOne({ text: 'late memo' });
    const before = await database();

    const { message, nextActions } = (await run(second, true)).assertNotOk();

    expect(message).toMatch(/^Nothing was dropped in this contract space: migration "001_both"/);
    expect(nextActions?.map(({ label }) => label).join('\n')).toContain(
      'the writes are stopped: rename memos to an unused name',
    );
    expect(await database()).toEqual(before);

    await db().collection('memos').rename('set_aside');
    await db().collection('notes').rename('memos');

    expect((await run(second, true)).ok).toBe(true);
    expect(await database()).toMatchObject({ notes: ['memo 1', 'memo 2'], memos: [] });
  });

  describe('when the second takes a copy that is made without a validator', () => {
    const validator = { $jsonSchema: { bsonType: 'object' } };
    const COPY = 'notes_new';
    const takeCopy = [
      renameCollection(COPY, 'notes'),
      setValidation('notes', validator.$jsonSchema),
      UNIQUE_CODE,
    ];

    beforeEach(async () => {
      await db().command({ collMod: 'notes', validator });
      await removeDuplicate();
    });

    const copyByMigration = async () => {
      const copies = {
        dirName: '000_copy',
        from: 'before',
        to: START,
        operations: [dataTransform('copy', { run: () => rawAggregate('notes', [{ $out: COPY }]) })],
      };
      await moveSignature(START, 'before');
      expect((await apply([copies], contract(START, {}, {}))).ok).toBe(true);
    };
    const copyByScript = async () => {
      await db()
        .collection('notes')
        .aggregate([{ $out: COPY }])
        .toArray();
    };

    it.each([
      ['an applied migration', copyByMigration],
      ['a script', copyByScript],
    ])(
      'stop, and finish with the copy of %s once the old one has another name',
      async (_name, copy) => {
        await copy();

        const { message, why } = (await run(takeCopy)).assertNotOk();

        expect(message).toMatch(/^Nothing was dropped in this contract space: /);
        expect(why).toContain('notes holds 1 document, and notes_new holds 1 document.');
        expect((await database()).notes).toEqual(['old note']);

        await db().collection('notes').rename('set_aside');

        expect(await migrate(takeCopy)).toBe('ok');
        expect((await database()).notes).toEqual(['old note']);
      },
    );

    it('stop as well when 8.0.1 stopped after the rename and something has written to the name of the copy since', async () => {
      await copyByMigration();
      await db().dropCollection('notes');
      await db().collection(COPY).rename('notes');
      await db().command({ collMod: 'notes', validator });
      await db().collection(COPY).insertOne({ text: 'late note' });

      const { why } = (await run(takeCopy)).assertNotOk();

      expect(why).toContain('notes_new looks as if MongoDB made it for a write');
      expect((await database()).notes).toEqual(['old note']);
    });
  });
});
