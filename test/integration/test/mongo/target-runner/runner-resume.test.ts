import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  MongoMigrationRunner,
  type MongoMigrationRunnerFailure,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import {
  collMod,
  createIndex,
  dataTransform,
  dropCollection,
  dropIndex,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const START = 'start';
const END = 'end';

/** Stops a run at the duplicate until `letFinish` has been called. */
const UNIQUE_N = createIndex('duplicates', [{ field: 'n', direction: 1 }], {
  name: 'n_unique',
  unique: true,
});
const increment = (collection: string) =>
  dataTransform(`increment ${collection}`, {
    run: () => rawUpdateMany(collection, {}, { $inc: { n: 1 } }),
  });
const copyOut = (from: string, to: string) =>
  dataTransform(`copy ${from}`, { run: () => rawAggregate(from, [{ $out: to }]) });
/** The documents of `from` that `to` does not have under the same `_id`. */
const missingIn = (from: string, to: string) =>
  rawAggregate(from, [
    { $lookup: { from: to, localField: '_id', foreignField: '_id', as: 'copied' } },
    { $match: { copied: [] } },
    { $limit: 1 },
  ]);

describe('a run of a migration that an earlier one left unfinished', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const dbName = 'resumed_migration';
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
    await adapter.initSignature(driver, APP_SPACE_ID, { storageHash: START, profileHash: 'p1' });
    await db()
      .collection('duplicates')
      .insertMany([{ n: 0 }, { n: 0 }]);
  });

  const letFinish = () =>
    db()
      .collection('duplicates')
      .updateOne({ n: 0 }, { $set: { n: 1 } });

  async function run(
    operations: readonly AnyMongoMigrationOperation[],
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    const result = await new MongoMigrationRunner(adapter.createRunnerDependencies(driver)).execute(
      {
        plan: {
          targetId: 'mongo',
          spaceId: APP_SPACE_ID,
          origin: { storageHash: START },
          destination: { storageHash: END },
          operations: JSON.parse(serializeMongoOps(operations)),
        },
        migrationEdges: [
          {
            dirName: '001_change',
            migrationHash: 'h1',
            from: START,
            to: END,
            operationCount: operations.length,
          },
        ],
        destinationContract: contract(END, {}, {}),
        policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
        frameworkComponents: [],
        strictVerification: false,
      },
    );
    return result.ok ? undefined : result.failure;
  }

  /** Runs `operations` up to the unique index, then removes the duplicate that stopped it. */
  async function stop(operations: readonly AnyMongoMigrationOperation[]): Promise<void> {
    expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
    await letFinish();
  }

  const documents = async (collection: string) =>
    (await db().collection(collection).find().sort({ _id: 1 }).toArray()).map(
      ({ _id, ...document }) => document,
    );
  const insert = (collection: string, ...rows: readonly Record<string, unknown>[]) =>
    db()
      .collection(collection)
      .insertMany(rows.map((row) => ({ ...row })));
  const recorded = async () => {
    const read = await adapter.readUnfinishedMigration(driver, APP_SPACE_ID);
    return read.kind === 'found' ? read.unfinished.operations.map(({ id }) => id) : read.kind;
  };

  describe('goes on after what has finished', () => {
    it('when a collection was rebuilt under its own name', async () => {
      await insert('items', { n: 1 }, { n: 2 });
      const rebuild = [
        copyOut('items', 'items_new'),
        dropCollection('items'),
        renameCollection('items_new', 'items'),
        increment('items'),
        UNIQUE_N,
      ];
      await stop(rebuild);

      expect(await run(rebuild)).toBeUndefined();

      expect(await documents('items')).toEqual([{ n: 2 }, { n: 3 }]);
      expect(await recorded()).toBe('none');
    });

    it('when two collections were swapped', async () => {
      await insert('a', { was: 'a' });
      await insert('b', { was: 'b' });
      const swap = [
        renameCollection('a', 'c'),
        renameCollection('b', 'a'),
        renameCollection('c', 'b'),
        UNIQUE_N,
      ];
      await stop(swap);

      expect(await run(swap)).toBeUndefined();

      expect({ a: await documents('a'), b: await documents('b') }).toEqual({
        a: [{ was: 'b' }],
        b: [{ was: 'a' }],
      });
    });

    it('when it stops several times, and after an operation was added at the end', async () => {
      await insert('a', { n: 0 });
      const first = [increment('a'), UNIQUE_N];
      expect(await run(first)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      expect(await run(first)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      await letFinish();

      expect(await run([...first, copyOut('a', 'b')])).toBeUndefined();

      expect(await documents('b')).toEqual([{ n: 1 }]);
    });

    it('when the schema check stopped the run after its last operation', async () => {
      await insert('a', { n: 0 });
      const operations = [increment('a')];
      await run([...operations, UNIQUE_N]);

      expect(await run(operations)).toBeUndefined();

      expect(await documents('a')).toEqual([{ n: 1 }]);
    });
  });

  describe('asks the checks again', () => {
    it('and fills a document written after the stop, so that the validator can be set', async () => {
      await insert('users', { name: 'ada' });
      const operations = [
        dataTransform('fill plan', {
          check: { source: () => rawAggregate('users', [{ $match: { plan: null } }]) },
          run: () => rawUpdateMany('users', { plan: null }, { $set: { plan: 'free' } }),
        }),
        UNIQUE_N,
        collMod('users', {
          validator: { $jsonSchema: { bsonType: 'object', required: ['plan'] } },
        }),
      ];
      await stop(operations);
      await insert('users', { name: 'late' });

      expect(await run(operations)).toBeUndefined();

      expect(await documents('users')).toEqual([
        { name: 'ada', plan: 'free' },
        { name: 'late', plan: 'free' },
      ]);
    });

    it('and builds an index again that somebody dropped, and drops one again that somebody built', async () => {
      const key = [{ field: 'n', direction: 1 }] as const;
      await insert('a', { n: 1 });
      await db().collection('a').createIndex({ old: 1 });
      const operations = [
        createIndex('a', key),
        dropIndex('a', [{ field: 'old', direction: 1 }]),
        UNIQUE_N,
      ];
      await stop(operations);
      await db().collection('a').dropIndex('n_1');
      await db().collection('a').createIndex({ old: 1 });

      expect(await run(operations)).toBeUndefined();

      expect((await db().collection('a').indexes()).map(({ name }) => name)).toEqual([
        '_id_',
        'n_1',
      ]);
    });
  });

  describe('stops before it changes anything', () => {
    const refusal = (reason: string) => ({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: expect.stringMatching(/^Nothing was changed: /),
      meta: expect.objectContaining({ reason, databaseUnchanged: true }),
    });

    it('when a finished operation is gone from the migration', async () => {
      await insert('a', { n: 0 });
      await stop([increment('a'), UNIQUE_N]);

      const gone = await run([UNIQUE_N]);

      expect(gone).toMatchObject(refusal('operationGone'));
      expect(gone?.why).toContain('restore ops.json and migration.json');

      expect(await documents('duplicates')).toEqual([{ n: 1 }, { n: 0 }]);
      expect(await recorded()).toEqual([increment('a').id]);
    });

    it('when a new operation comes before a finished rename of its collection', async () => {
      await insert('a', { n: 0 });
      const rename = renameCollection('a', 'b');
      await stop([rename, UNIQUE_N]);

      expect(await run([increment('a'), rename, UNIQUE_N])).toMatchObject(
        refusal('operationInserted'),
      );
    });

    it('when a collection was renamed back, though the run stopped at an index on it, and goes on once that is undone', async () => {
      await insert('a', { code: 'x' }, { code: 'x' });
      const operations = [
        copyOut('a', 'b'),
        dropCollection('a'),
        renameCollection('b', 'a'),
        createIndex('a', [{ field: 'code', direction: 1 }], { unique: true }),
      ];
      expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      await db().collection('a').deleteOne({ code: 'x' });
      await db().collection('a').rename('b');

      expect(await run(operations)).toMatchObject(refusal('collectionsReplaced'));

      await db().collection('b').rename('a');
      expect(await run(operations)).toBeUndefined();
      expect(await documents('a')).toEqual([{ code: 'x' }]);
    });
  });

  describe('that copied a collection before the stop', () => {
    const drop = dropCollection('orders');

    beforeEach(async () => {
      await insert('orders', { code: 'a' }, { code: 'b' });
    });

    it('makes a $out copy again with the documents written since, before it drops the source', async () => {
      const operations = [copyOut('orders', 'orders_new'), increment('orders_new'), UNIQUE_N, drop];
      await stop(operations);
      await insert('orders', { code: 'late' });

      expect(await run(operations)).toBeUndefined();

      expect(await documents('orders_new')).toEqual([
        { code: 'a', n: 1 },
        { code: 'b', n: 1 },
        { code: 'late', n: 1 },
      ]);
    });

    it('keeps the copy when somebody has emptied the source', async () => {
      const operations = [copyOut('orders', 'orders_new'), UNIQUE_N, drop];
      await stop(operations);
      await db().collection('orders').deleteMany({});

      expect(await run(operations)).toBeUndefined();

      expect(await documents('orders_new')).toEqual([{ code: 'a' }, { code: 'b' }]);
    });

    it('goes back to the copy again when the run stops after it went back', async () => {
      const operations = [copyOut('orders', 'orders_new'), UNIQUE_N, drop];
      expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      await insert('orders', { code: 'late' });
      expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      expect(await recorded()).toEqual([operations[0]?.id]);
      await insert('orders', { code: 'later' });
      await letFinish();

      expect(await run(operations)).toBeUndefined();

      expect((await documents('orders_new')).map(({ code }) => code)).toEqual([
        'a',
        'b',
        'late',
        'later',
      ]);
    });

    /** A copy into a collection that has documents of its own, so it can't be made anew: it merges by another field. */
    const mergeByCode = (check?: { readonly source: () => ReturnType<typeof rawAggregate> }) =>
      dataTransform('merge orders', {
        ...(check === undefined ? {} : { check }),
        run: () =>
          rawAggregate('orders', [
            { $project: { _id: 0 } },
            { $merge: { into: 'orders_all', on: 'code' } },
          ]),
      });

    it('stops at another copy, and finishes once the documents are copied and the copy has a check', async () => {
      await db().collection('orders_all').createIndex({ code: 1 }, { unique: true });
      const rest = [increment('orders_all'), UNIQUE_N, drop];
      await stop([mergeByCode(), ...rest]);
      await insert('orders', { code: 'late' });

      const stopped = await run([mergeByCode(), ...rest]);

      expect(stopped).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { reason: 'copyBehind', databaseUnchanged: true },
      });
      expect(stopped?.why).toContain('give the copy a check in migration.ts');
      expect(await documents('orders')).toHaveLength(3);

      const checked = mergeByCode({
        source: () =>
          rawAggregate('orders', [
            {
              $lookup: { from: 'orders_all', localField: 'code', foreignField: 'code', as: 'all' },
            },
            { $match: { all: [] } },
          ]),
      });
      expect(await run([checked, ...rest])).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { reason: 'operationLeftOut', databaseUnchanged: true },
      });

      await insert('orders_all', { code: 'late', n: 1 });
      expect(await run([checked, ...rest])).toBeUndefined();
      expect(await documents('orders_all')).toEqual([
        { code: 'a', n: 1 },
        { code: 'b', n: 1 },
        { code: 'late', n: 1 },
      ]);
    });

    it('stops before a $merge that would write the old values over what a later operation changed', async () => {
      await db()
        .collection('orders')
        .updateMany({}, { $set: { n: 0 } });
      const merge = dataTransform('merge orders', {
        run: () => rawAggregate('orders', [{ $merge: 'orders_all' }]),
      });
      const operations = [merge, increment('orders_all'), UNIQUE_N, drop];
      await stop(operations);

      const stopped = await run(operations);

      expect(stopped).toMatchObject({
        meta: {
          reason: 'copyBehind',
          operationId: merge.id,
          laterOperationId: increment('orders_all').id,
          databaseUnchanged: true,
        },
      });
      expect(await documents('orders_all')).toEqual([
        { code: 'a', n: 1 },
        { code: 'b', n: 1 },
      ]);
    });

    it('makes a $merge on _id again with the documents written since, before it drops the source', async () => {
      const merge = dataTransform('merge orders', {
        run: () => rawAggregate('orders', [{ $merge: 'orders_all' }]),
      });
      const operations = [merge, UNIQUE_N, drop];
      await stop(operations);
      await insert('orders', { code: 'late' });

      expect(await run(operations)).toBeUndefined();

      expect((await documents('orders_all')).map(({ code }) => code)).toEqual(['a', 'b', 'late']);
    });

    it('makes a $out with a check, and the unchecked operations on its target, again when documents are missing', async () => {
      const copy = dataTransform('copy orders', {
        check: { source: () => missingIn('orders', 'orders_new') },
        run: () => rawAggregate('orders', [{ $out: 'orders_new' }]),
      });
      const operations = [copy, increment('orders_new'), UNIQUE_N];
      await stop(operations);
      await insert('orders', { code: 'late' });

      expect(await run(operations)).toBeUndefined();

      expect((await documents('orders_new')).map(({ n }) => n)).toEqual([1, 1, 1]);
    });
  });
});
