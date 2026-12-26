import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import {
  MongoMigrationRunner,
  type MongoMigrationRunnerFailure,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import {
  collMod,
  createCollection,
  createIndex,
  dataTransform,
  deleteDocuments,
  dropCollection,
  dropIndex,
  fillField,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  unsetField,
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

  interface RunOptions {
    /** The operations of a second pending migration. */
    readonly later?: readonly AnyMongoMigrationOperation[] | undefined;
    /** What another command does just before this run takes the record over. */
    readonly beforeTakeOver?: () => Promise<unknown>;
    /** Whether an earlier contract space of the command has changed the database. */
    readonly databaseChangedBefore?: boolean;
    /** Leaves out the second migration, as `--to` with the name of the first does. */
    readonly onlyFirst?: boolean;
    /** The process dies after it has run the operation with this id, before it is recorded. */
    readonly diesAfter?: string;
  }

  async function run(
    operations: readonly AnyMongoMigrationOperation[],
    {
      later,
      onlyFirst = false,
      diesAfter,
      beforeTakeOver,
      databaseChangedBefore = false,
    }: RunOptions = {},
  ): Promise<MongoMigrationRunnerFailure | undefined> {
    const dependencies = adapter.createRunnerDependencies(driver);
    const { addFinishedOperation, takeOverUnfinishedMigration } = dependencies.prismaCollectionOps;
    const origin = (await adapter.readSignature(driver, APP_SPACE_ID))?.storageHash ?? START;
    const migrations = [
      {
        dirName: '001_change',
        from: START,
        to: later === undefined ? END : 'middle',
        operations,
      },
      ...(later === undefined || onlyFirst
        ? []
        : [{ dirName: '002_later', from: 'middle', to: END, operations: later }]),
    ].filter(({ from }) => origin === START || from === origin);
    const destination = migrations.at(-1)?.to ?? END;
    const result = await new MongoMigrationRunner({
      ...dependencies,
      prismaCollectionOps: {
        ...dependencies.prismaCollectionOps,
        takeOverUnfinishedMigration: async (...args) => {
          await beforeTakeOver?.();
          return takeOverUnfinishedMigration(...args);
        },
        addFinishedOperation: (...args) =>
          args[2].id === diesAfter
            ? Promise.reject(new Error('the process died'))
            : addFinishedOperation(...args),
      },
    }).execute({
      plan: {
        targetId: 'mongo',
        spaceId: APP_SPACE_ID,
        origin: { storageHash: origin },
        destination: { storageHash: destination },
        operations: JSON.parse(
          serializeMongoOps(migrations.flatMap((migration) => migration.operations)),
        ),
      },
      migrationEdges: migrations.map(({ dirName, from, to, operations: own }) => ({
        dirName,
        migrationHash: dirName,
        from,
        to,
        operationCount: own.length,
      })),
      destinationContract: contract(destination, {}, {}),
      policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
      frameworkComponents: [],
      strictVerification: false,
      databaseChangedBefore,
    });
    return result.ok ? undefined : result.failure;
  }

  /** Runs `operations` up to the unique index, then removes the duplicate that stopped it. */
  async function stop(
    operations: readonly AnyMongoMigrationOperation[],
    options: RunOptions = {},
  ): Promise<void> {
    expect(await run(operations, options)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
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

  /** Runs the statements that the message prints, as mongosh does. */
  const runStatements = async (why: string | undefined): Promise<number[]> => {
    const statements = [...(why ?? '').matchAll(/^ *db\.prisma_signatures\.updateOne\((.*)\)$/gm)];
    const modified: number[] = [];
    for (const [, args = ''] of statements) {
      const [filter, update]: [Record<string, unknown>, Record<string, unknown>] = new Function(
        `return [${args}];`,
      )();
      const result = await db().collection('prisma_signatures').updateOne(filter, update);
      modified.push(result.modifiedCount);
    }
    return modified;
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

  it('does not mind that somebody restored a collection about which only checks decide', async () => {
    await insert('users', { n: 1 });
    const operations = [createIndex('users', [{ field: 'n', direction: 1 }]), UNIQUE_N];
    await stop(operations);
    await db().dropCollection('users');
    await insert('users', { n: 2 });

    expect(await run(operations)).toBeUndefined();

    expect(await documents('users')).toEqual([{ n: 2 }]);
    expect(await db().collection('users').indexes()).toHaveLength(2);
  });

  it('repeats an interrupted update in a migration that goes past it, so what it has changed is undone first', async () => {
    await db().createCollection('prices', { validator: { n: { $lt: 10 } } });
    await insert('prices', { n: 1 }, { n: 9 }, { n: 1 });
    await insert('a', { n: 0 });
    expect(await run([increment('a'), increment('prices'), UNIQUE_N])).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.stringContaining('Documents the update changed before the error stay changed'),
    });
    expect(await documents('prices')).toEqual([{ n: 2 }, { n: 9 }, { n: 1 }]);
    expect(await recorded()).toEqual([increment('a').id]);

    await db()
      .collection('prices')
      .updateOne({ n: 2 }, { $inc: { n: -1 } });
    const past = [
      increment('a'),
      collMod('prices', {
        validator: { $jsonSchema: { properties: { n: { maximum: 100 } } } },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      increment('prices'),
    ];
    expect(await run(past)).toBeUndefined();

    expect(await documents('prices')).toEqual([{ n: 2 }, { n: 10 }, { n: 2 }]);
    expect(await documents('a')).toEqual([{ n: 1 }]);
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

    it('and says how a migration that goes past it makes every change once', async () => {
      const values = () => documents('a');
      const rename = renameCollection('b', 'c');
      await insert('a', { n: 5 });
      await insert('b', { n: 0 });
      await stop([increment('a'), rename, UNIQUE_N]);
      const past = [increment('a')];

      const stopped = await run(past);
      expect(stopped).toMatchObject(refusal('operationGone'));
      expect(stopped?.why).toContain(
        `put the operations that have finished (${increment('a').id} and ${rename.id}) at the start`,
      );
      expect(await values()).toEqual([{ n: 6 }]);
      const late = await db().collection('a').insertOne({ n: 5 });
      await db()
        .collection('a')
        .updateMany({ _id: { $ne: late.insertedId } }, { $inc: { n: -1 } });
      expect(await runStatements(stopped?.why)).toEqual([1]);

      expect(await run(past)).toBeUndefined();
      expect(await values()).toEqual([{ n: 6 }, { n: 6 }]);
    });

    it('and a check in the migration that goes past it leaves what is changed already alone', async () => {
      const unmarked = { label: { $not: { $regex: '^x-' } } };
      const mark = [{ $set: { label: { $concat: ['x-', '$label'] } } }];
      const rename = renameCollection('b', 'c');
      await insert('a', { label: 'old' });
      await insert('b', { n: 0 });
      await stop([
        dataTransform('mark', { run: () => rawUpdateMany('a', {}, mark) }),
        rename,
        UNIQUE_N,
      ]);
      const past = [
        dataTransform('mark', {
          check: { source: () => rawAggregate('a', [{ $match: unmarked }]) },
          run: () => rawUpdateMany('a', unmarked, mark),
        }),
      ];
      const stopped = await run(past);
      expect(stopped).toMatchObject(refusal('operationGone'));
      await insert('a', { label: 'late' });
      expect(await runStatements(stopped?.why)).toEqual([1]);

      expect(await run(past)).toBeUndefined();

      expect(await documents('a')).toEqual([{ label: 'x-old' }, { label: 'x-late' }]);
    });

    it('when a new operation comes before a finished rename of its collection', async () => {
      await insert('a', { n: 0 });
      const rename = renameCollection('a', 'b');
      await stop([rename, UNIQUE_N]);

      expect(await run([increment('a'), rename, UNIQUE_N])).toMatchObject(
        refusal('operationInserted'),
      );
    });

    it('when a collection was replaced since, and goes on when that was on purpose', async () => {
      await insert('a', { n: 0 });
      const operations = [increment('a'), UNIQUE_N];
      await stop(operations);
      await db().dropCollection('a');
      await insert('a', { n: 5 });

      const stopped = await run(operations);
      expect(stopped).toMatchObject(refusal('collectionsReplaced'));
      expect(stopped?.why).toContain(
        'make a backup, run this in mongosh, and run the command again.\n     db.prisma_signatures.updateOne({ _id: "app" }, { $pull: { "unfinishedMigration.collections": { name: "a" } } })',
      );

      await db()
        .collection<{ _id: string; unfinishedMigration: { collections: { name: string }[] } }>(
          'prisma_signatures',
        )
        .updateOne(
          { _id: APP_SPACE_ID },
          { $pull: { 'unfinishedMigration.collections': { name: { $in: ['a'] } } } },
        );
      expect(await run(operations)).toBeUndefined();
      expect(await documents('a')).toEqual([{ n: 5 }]);
    });

    it('when one collection was replaced and another is missing, and offers to accept only the first', async () => {
      await insert('a', { n: 0 });
      await insert('b', { n: 0 });
      const operations = [increment('a'), increment('b'), UNIQUE_N];
      await stop(operations);
      await db().dropCollection('a');
      await insert('a', { n: 5 });
      await db().collection('b').rename('b_old');

      const stopped = await run(operations);
      expect(stopped).toMatchObject(refusal('collectionsReplaced'));
      expect(stopped?.why).toContain('{ name: "a" }');
      expect(stopped?.why).not.toContain('{ name: "b" }');

      await db()
        .collection<{ _id: string; unfinishedMigration: { collections: { name: string }[] } }>(
          'prisma_signatures',
        )
        .updateOne(
          { _id: APP_SPACE_ID },
          { $pull: { 'unfinishedMigration.collections': { name: 'a' } } },
        );
      expect(await run(operations)).toMatchObject(refusal('collectionsReplaced'));
      await db().collection('b_old').rename('b');
      expect(await run(operations)).toBeUndefined();
      expect({ a: await documents('a'), b: await documents('b') }).toEqual({
        a: [{ n: 5 }],
        b: [{ n: 1 }],
      });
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
    const deletes = (check: boolean) =>
      check
        ? deleteDocuments({ collection: 'orders', filter: { code: { $exists: true } } })
        : dataTransform('delete orders', {
            run: () => ({
              ...rawAggregate('orders', []),
              command: new RawDeleteManyCommand('orders', {}),
            }),
          });
    const OUT = copyOut('orders', 'copies');
    const MERGE = dataTransform('merge orders', {
      run: () => rawAggregate('orders', [{ $merge: 'copies' }]),
    });
    const checked = (stage: Record<string, unknown>) =>
      dataTransform('copy orders', {
        check: { source: () => missingIn('orders', 'copies') },
        run: () => rawAggregate('orders', [stage]),
      });
    const codes = async (collection: string) =>
      (await documents(collection)).map(({ code }) => code).sort();
    const late = (code = 'late') => insert('orders', { code });
    const BEHIND = {
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { reason: 'copyBehind', databaseUnchanged: true },
    };

    beforeEach(async () => {
      await insert('orders', { code: 'a' }, { code: 'b' });
    });

    describe.each([
      { removal: 'a pending drop', rest: [UNIQUE_N, drop] },
      { removal: 'a pending delete', rest: [UNIQUE_N, deletes(false)] },
      { removal: 'a finished delete that its check runs again', rest: [deletes(true), UNIQUE_N] },
      {
        removal: 'a drop under a new name',
        rest: [UNIQUE_N, renameCollection('orders', 'orders_old'), dropCollection('orders_old')],
      },
      { removal: 'a drop in the next migration', rest: [UNIQUE_N], later: [drop] },
    ])('before $removal', ({ rest, later }) => {
      it('takes a late document along with a $merge, and doubles nothing', async () => {
        const operations = [MERGE, ...rest];
        await stop(operations, { later });
        await late();

        expect(await run(operations, { later })).toBeUndefined();

        expect(await codes('copies')).toEqual(['a', 'b', 'late']);
      });

      it.each([
        ['without a check', OUT],
        ['with a check', checked({ $out: 'copies' })],
      ])('stops at a $out %s, and never makes it again', async (_name, out) => {
        const operations = [out, ...rest];
        await stop(operations, { later });
        const copied = await codes('copies');
        await late();
        const left = await codes('orders');

        const stopped = await run(operations, { later });

        expect(stopped).toMatchObject(BEHIND);
        expect(stopped?.why).not.toContain('check');
        expect(await codes('copies')).toEqual(copied);
        expect(await codes('orders')).toEqual(left);

        await insert('copies', { code: 'late' });
        await db().collection('orders').deleteMany({});
        await late('later');
        expect(await run(operations, { later })).toMatchObject(BEHIND);

        await insert('copies', { code: 'later' });
        await db().collection('orders').deleteMany({});
        expect(await run(operations, { later })).toBeUndefined();
        expect(await codes('copies')).toEqual(['a', 'b', 'late', 'later']);
      });
    });

    it('goes on when the user has dropped the source, as the message says', async () => {
      const operations = [OUT, UNIQUE_N, drop];
      await stop(operations);

      const stopped = await run(operations);
      expect(stopped).toMatchObject(BEHIND);
      expect(stopped?.why).toContain('Drop orders, as');

      await db().dropCollection('orders');
      expect(await run(operations)).toBeUndefined();
      expect(await codes('copies')).toEqual(['a', 'b']);
    });

    it('leaves a $out alone after a finished delete without a check, and the late document where it is', async () => {
      const operations = [checked({ $out: 'copies' }), deletes(false), UNIQUE_N];
      await stop(operations);
      await late();

      expect(await run(operations)).toBeUndefined();

      expect({ copies: await codes('copies'), orders: await codes('orders') }).toEqual({
        copies: ['a', 'b'],
        orders: ['late'],
      });
    });

    describe('when the process died between the drop of the source and its record, and the source was written again', () => {
      const rest = [drop, renameCollection('copies', 'orders')];

      it('stops at a $out, which holds the only copy', async () => {
        const operations = [OUT, ...rest];
        await stop(operations, { diesAfter: drop.id });
        await late();

        expect(await run(operations)).toMatchObject(BEHIND);

        expect(await codes('copies')).toEqual(['a', 'b']);
        expect(await codes('orders')).toEqual(['late']);
      });

      it('takes the late document along with a $merge', async () => {
        const operations = [MERGE, ...rest];
        await stop(operations, { diesAfter: drop.id });
        await late();

        expect(await run(operations)).toBeUndefined();

        expect(await codes('orders')).toEqual(['a', 'b', 'late']);
      });
    });

    it('stops when a delete was interrupted, also after the migration was edited in between', async () => {
      const operations = [OUT, deletes(false)];
      await stop([OUT, UNIQUE_N]);
      await db().collection('orders').deleteOne({ code: 'a' });

      for (const edited of [
        operations,
        [OUT, createIndex('copies', [{ field: 'code', direction: 1 }]), deletes(false)],
        [OUT, drop],
      ]) {
        expect(await run(edited)).toMatchObject(BEHIND);
      }
      expect(await codes('copies')).toEqual(['a', 'b']);
    });

    it('names the collection that holds the copy after a rename', async () => {
      const operations = [
        checked({ $merge: 'copies' }),
        renameCollection('copies', 'archive'),
        UNIQUE_N,
        drop,
      ];
      await stop(operations);
      await late();

      const stopped = await run(operations);

      expect(stopped).toMatchObject(BEHIND);
      expect(stopped?.message).toContain('collection archive may lack');
      expect(stopped?.why).toContain('Compare orders with archive');
      expect(await codes('orders')).toEqual(['a', 'b', 'late']);
    });

    it.each([
      [
        'copied on into another collection',
        [
          dataTransform('copy on', { run: () => rawAggregate('copies', [{ $merge: 'all' }]) }),
          dropCollection('copies'),
        ],
        drop,
      ],
      [
        'changed by a transform with a check',
        [
          dataTransform('fill copies', {
            check: { source: () => rawAggregate('copies', [{ $match: { n: null } }]) },
            run: () => rawUpdateMany('copies', { n: null }, { $set: { n: 1 } }),
          }),
        ],
        deletes(false),
      ],
      ['changed by one without a check', [increment('copies')], drop],
    ])('stops at a $merge whose target was %s', async (_name, since, removal) => {
      const operations = [MERGE, ...since, UNIQUE_N, removal];
      await stop(operations);
      await late();

      expect(await run(operations)).toMatchObject(BEHIND);

      expect(await codes('orders')).toEqual(['a', 'b', 'late']);
    });

    it('goes on after two planned moves into one collection, and doubles nothing', async () => {
      await insert('orders', { kind: 'x' }, { kind: 'y' });
      const move = (kind: string) => [
        dataTransform(`move ${kind}`, {
          run: () => rawAggregate('orders', [{ $match: { kind } }, { $merge: { into: 'copies' } }]),
        }),
        deleteDocuments({ collection: 'orders', filter: { kind } }),
      ];
      const operations = [...move('x'), ...move('y'), UNIQUE_N];
      await stop(operations);
      await insert('orders', { kind: 'y' });

      expect(await run(operations)).toBeUndefined();

      expect((await documents('copies')).map(({ kind }) => kind)).toEqual(['x', 'y', 'y']);
      expect(await codes('orders')).toEqual(['a', 'b']);
    });

    it.each([
      ['nobody wrote in between', []],
      ['a document was written in between', ['late']],
    ])('makes a $merge with a check again when %s', async (_name, written) => {
      const operations = [checked({ $merge: 'copies' }), UNIQUE_N, drop];
      await stop(operations);
      for (const code of written) await late(code);

      expect(await run(operations)).toBeUndefined();

      expect(await codes('copies')).toEqual(['a', 'b', ...written]);
    });

    it('stops at a $merge that would write over what a later one had brought, and keeps that', async () => {
      const users = await db().collection('orders').find().toArray();
      await db()
        .collection('profiles')
        .insertMany(users.map(({ _id }) => ({ _id, bio: 'x' })));
      const operations = [
        dataTransform('merge orders', {
          run: () =>
            rawAggregate('orders', [{ $merge: { into: 'copies', whenMatched: 'replace' } }]),
        }),
        dataTransform('merge profiles', {
          run: () => rawAggregate('profiles', [{ $merge: 'copies' }]),
        }),
        dropCollection('profiles'),
        UNIQUE_N,
        drop,
      ];
      await stop(operations);

      expect(await run(operations)).toMatchObject(BEHIND);

      await db().dropCollection('orders');
      expect(await run(operations)).toBeUndefined();
      expect(await documents('copies')).toEqual([
        { code: 'a', bio: 'x' },
        { code: 'b', bio: 'x' },
      ]);
    });

    it('goes on when a later change of the source touches no document that the copy took', async () => {
      await insert('orders', { kind: 'x' }, { kind: 'y', n: '1' });
      const operations = [
        dataTransform('move x', {
          run: () => rawAggregate('orders', [{ $match: { kind: 'x' } }, { $merge: 'copies' }]),
        }),
        deleteDocuments({ collection: 'orders', filter: { kind: 'x' } }),
        increment('copies'),
        UNIQUE_N,
        dataTransform('set n', {
          run: () => rawUpdateMany('orders', { kind: 'y' }, { $set: { n: 1 } }),
        }),
      ];
      await stop(operations);

      expect(await run(operations)).toBeUndefined();

      expect(await documents('copies')).toEqual([{ kind: 'x', n: 1 }]);
    });

    it('goes on after a finished delete before the copy, which would have removed the document anyway', async () => {
      const operations = [
        deleteDocuments({ collection: 'orders', filter: { test: true } }),
        OUT,
        UNIQUE_N,
      ];
      await stop(operations);
      await insert('orders', { code: 'late', test: true });

      expect(await run(operations)).toBeUndefined();

      expect(await codes('orders')).toEqual(['a', 'b']);
    });

    it('refuses to empty the copy when the source was renamed away and the record removed', async () => {
      const operations = [OUT, drop, renameCollection('copies', 'orders'), UNIQUE_N];
      await stop(operations);
      await db().collection('orders').rename('copies');

      const replaced = await run(operations);
      expect(replaced).toMatchObject({ meta: { reason: 'collectionsReplaced' } });
      expect(replaced?.why).not.toContain('$unset');
      await db()
        .collection<{ _id: string }>('prisma_signatures')
        .updateOne({ _id: APP_SPACE_ID }, { $unset: { unfinishedMigration: '' } });

      const refused = await run(operations);
      expect(refused).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { reason: 'copySourceEmpty', databaseUnchanged: true },
      });
      expect(await codes('copies')).toEqual(['a', 'b']);

      await db().collection('copies').rename('orders');
      expect(await run(operations)).toBeUndefined();
      expect(await codes('orders')).toEqual(['a', 'b']);
    });

    it.each([
      ['is empty', [] as readonly string[]],
      ['is missing, though one that is only looked up exists', ['codes']],
    ])('refuses to empty the copy when the source %s', async (_name, lookedUp) => {
      const copy = dataTransform('copy orders', {
        run: () =>
          rawAggregate('orders', [
            ...lookedUp.map((from) => ({
              $lookup: { from, localField: 'code', foreignField: 'code', as: from },
            })),
            { $out: 'copies' },
          ]),
      });
      await insert('copies', { code: 'only' });
      if (lookedUp.length === 0) await db().collection('orders').deleteMany({});
      else {
        await db().dropCollection('orders');
        await insert('codes', { code: 'a' });
      }

      expect(await run([copy])).toMatchObject({ meta: { reason: 'copySourceEmpty' } });
      expect(await codes('copies')).toEqual(['only']);
    });

    it('does not say that nothing changed when an earlier contract space has changed the database', async () => {
      await insert('copies', { code: 'only' });
      await db().collection('orders').deleteMany({});

      expect(await run([OUT], { databaseChangedBefore: true })).toMatchObject({
        meta: { reason: 'copySourceEmpty', databaseUnchanged: false },
      });
    });

    it('stops when the other run has gone on to its next migration before this one takes the record over', async () => {
      await stop([OUT, UNIQUE_N]);

      const stopped = await run([OUT, UNIQUE_N], {
        beforeTakeOver: () =>
          db()
            .collection<{ _id: string }>('prisma_signatures')
            .updateOne(
              { _id: APP_SPACE_ID },
              { $set: { 'unfinishedMigration.migration.name': '002_next' } },
            ),
      });

      expect(stopped).toMatchObject({ code: 'MIGRATION.CONCURRENT_CHANGE' });
      expect((await db().collection('duplicates').indexes()).length).toBe(1);
    });

    it('stops before an update that takes a list with a null for a missing value', async () => {
      const operations = [
        OUT,
        UNIQUE_N,
        dataTransform('fill tags', {
          run: () => rawUpdateMany('orders', { tags: null }, { $set: { tags: [] } }),
        }),
      ];
      await stop(operations);
      await insert('orders', { code: 'late', tags: [null, 'keep'] });

      expect(await run(operations)).toMatchObject(BEHIND);
      expect((await documents('orders')).at(-1)).toEqual({ code: 'late', tags: [null, 'keep'] });
    });

    describe('and then fills a nested field with an update written by hand', () => {
      const MISSING = { 'a.b': { $exists: false } };
      const fill = (update: Parameters<typeof rawUpdateMany>[2]) =>
        dataTransform('fill a.b', { run: () => rawUpdateMany('orders', MISSING, update) });

      it.each([
        ['a number', 5],
        ['a list', ['x']],
      ])('stops before a pipeline that replaces %s', async (_name, a) => {
        const operations = [OUT, UNIQUE_N, fill([{ $set: { 'a.b': 1 } }])];
        await stop(operations);
        await insert('orders', { code: 'late', a });

        const stopped = await run(operations);

        expect((await documents('orders')).at(-1)).toEqual({ code: 'late', a });
        expect(stopped).toMatchObject(BEHIND);
      });

      it('stops before a plain $set through every element of a list', async () => {
        const operations = [
          OUT,
          UNIQUE_N,
          dataTransform('fill every qty', {
            run: () =>
              rawUpdateMany(
                'orders',
                { 'items.$[].qty': { $exists: false }, items: { $exists: true } },
                { $set: { 'items.$[].qty': 1 } },
              ),
          }),
        ];
        await stop(operations);
        await insert('orders', { code: 'late', items: [{ qty: 7 }] });

        const stopped = await run(operations);

        expect((await documents('orders')).at(-1)).toEqual({ code: 'late', items: [{ qty: 7 }] });
        expect(stopped).toMatchObject(BEHIND);
      });

      it('goes on with a plain $set, which MongoDB refuses where it would replace a value', async () => {
        const operations = [OUT, UNIQUE_N, fill({ $set: { 'a.b': 1 } })];
        await stop(operations);
        await insert('orders', { code: 'late', a: { c: 1 } });

        expect(await run(operations)).toBeUndefined();

        expect((await documents('orders')).at(-1)).toEqual({ code: 'late', a: { c: 1, b: 1 } });
      });

      it('keeps the value when MongoDB refuses a plain $set', async () => {
        const operations = [OUT, UNIQUE_N, fill({ $set: { 'a.b': 1 } })];
        await stop(operations);
        await insert('orders', { code: 'late', a: 5 });

        expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });

        expect((await documents('orders')).at(-1)).toEqual({ code: 'late', a: 5 });
      });
    });

    it('copies documents that only a $unionWith brings', async () => {
      await insert('copies', { code: 'old' });
      const copy = dataTransform('copy both', {
        run: () =>
          rawAggregate('nothing', [{ $unionWith: { coll: 'orders' } }, { $out: 'copies' }]),
      });

      expect(await run([copy])).toBeUndefined();
      expect(await codes('copies')).toEqual(['a', 'b']);
    });

    it('says which name the source has now to who makes a copy by hand before its rename', async () => {
      const operations = [
        OUT,
        UNIQUE_N,
        renameCollection('orders', 'orders_old'),
        copyOut('orders_old', 'second'),
        dropCollection('orders_old'),
      ];
      await stop(operations);

      const stopped = await run(operations);
      expect(stopped).toMatchObject(BEHIND);
      expect(stopped?.why).toContain(
        'names the collection orders_old, which is still called orders',
      );

      await db()
        .collection('orders')
        .aggregate([{ $out: 'second' }])
        .toArray();
      await db().collection('orders').deleteMany({});
      expect(await runStatements(stopped?.why)).toEqual([1]);
      expect(await run(operations)).toBeUndefined();
      expect({ copies: await codes('copies'), second: await codes('second') }).toEqual({
        copies: ['a', 'b'],
        second: ['a', 'b'],
      });
    });

    it('keeps what was written since the backup when the source is restored to run the copy again', async () => {
      const operations = [OUT, drop];
      const backup = await db().collection('orders').find().toArray();
      await late();
      expect(await run([...operations, UNIQUE_N])).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
      });
      await insert('copies', { code: 'later' });
      await db()
        .collection<{ _id: string }>('prisma_signatures')
        .updateOne({ _id: APP_SPACE_ID }, { $unset: { unfinishedMigration: '' } });

      const refused = await run(operations);
      expect(refused).toMatchObject({ meta: { reason: 'copySourceEmpty' } });
      const why = refused?.why ?? '';
      expect(why).toContain(
        'rename copies to an unused name, restore orders from a backup made before the migration first ran, run the statement above in mongosh, and run the command again',
      );
      expect(why).not.toContain('Stop the writes');

      await db().collection('copies').rename('copies_aside');
      await db().collection('orders').insertMany(backup);
      expect(await run(operations)).toBeUndefined();
      await db()
        .collection('copies_aside')
        .aggregate([{ $merge: 'copies' }])
        .toArray();
      expect(await codes('copies')).toEqual(['a', 'b', 'late', 'later']);
    });

    it('names every copy of the source, and says not to delete from them what the source lacks', async () => {
      const toArchive = dataTransform('archive orders', {
        run: () => rawAggregate('orders', [{ $merge: 'archive' }]),
      });
      const operations = [toArchive, OUT, deletes(true), UNIQUE_N];
      await stop(operations);
      await late();

      const stopped = await run(operations);
      expect(stopped).toMatchObject(BEHIND);
      expect(stopped?.message).toContain('collections copies and archive may lack documents');
      expect(stopped?.why).toContain('Compare orders with copies');
      expect(stopped?.why).toContain('Compare orders with archive');
      expect(stopped?.why).toContain('Delete nothing from the copy because orders lacks it');

      const missing = await db().collection('orders').findOne({ code: 'late' });
      await db()
        .collection('copies')
        .insertOne({ ...missing });
      await db()
        .collection('archive')
        .insertOne({ ...missing });
      await db().collection('orders').deleteMany({});
      expect(await run(operations)).toBeUndefined();
      for (const copy of ['copies', 'archive']) {
        expect(await codes(copy)).toEqual(['a', 'b', 'late']);
      }
    });

    it.each([
      ['a $merge', { $merge: 'second' }, []],
      ['a $out', { $out: 'second' }, []],
      [
        'a $merge into a collection the run still has to make',
        { $merge: 'second' },
        [createCollection('second')],
      ],
      [
        'a $out into a collection the run still has to make',
        { $out: 'second' },
        [createCollection('second')],
      ],
    ])(
      'has %s that still reads the source made by hand before the source goes',
      async (_name, stage, make) => {
        const second = dataTransform('second copy', {
          run: () => rawAggregate('orders', [stage]),
        });
        const operations = [OUT, UNIQUE_N, ...make, second, drop];
        await stop(operations);
        await late();

        const stopped = await run(operations);
        expect(stopped).toMatchObject(BEHIND);
        const why = stopped?.why ?? '';
        expect(why.indexOf(second.id)).toBeGreaterThan(-1);
        expect(why.indexOf(second.id)).toBeLessThan(why.indexOf('Drop orders, as'));

        const missing = await db().collection('orders').findOne({ code: 'late' });
        await db()
          .collection('copies')
          .insertOne({ ...missing });
        if (make.length > 0) await db().createCollection('second');
        await db().collection('orders').aggregate([stage]).toArray();
        await db().dropCollection('orders');
        expect((await runStatements(why)).every((count) => count === 1)).toBe(true);
        expect(await run(operations)).toBeUndefined();
        for (const copy of ['copies', 'second']) {
          expect(await codes(copy)).toEqual(['a', 'b', 'late']);
        }
      },
    );

    it('sees a late change of a document that the migration has marked as copied', async () => {
      const operations = [
        dataTransform('copy open orders', {
          run: () =>
            rawAggregate('orders', [{ $match: { moved: { $ne: true } } }, { $merge: 'copies' }]),
        }),
        dataTransform('mark orders', {
          run: () => rawUpdateMany('orders', {}, { $set: { moved: true } }),
        }),
        UNIQUE_N,
        deleteDocuments({ collection: 'orders', filter: { moved: true } }),
      ];
      await stop(operations);
      await db()
        .collection('orders')
        .updateOne({ code: 'a' }, { $set: { price: 5 } });

      const next = await run(operations);
      expect(next === undefined ? await documents('copies') : next.meta).toMatchObject({
        reason: 'copyBehind',
      });
    });

    describe('whose user runs the command again after any of its steps', () => {
      const SECOND = copyOut('orders', 'second');
      const TO_CENTS = dataTransform('to cents', {
        run: () => rawUpdateMany('orders', {}, { $mul: { price: 100 } }),
      });
      const stopWrites = async () => {};
      const bringUpToDate = async () => {
        await db()
          .collection('orders')
          .aggregate([{ $merge: 'copies' }])
          .toArray();
      };
      /** The statement of the message, when it has one. */
      const tell = async (why: string | undefined) => {
        const statements = (why ?? '').includes('$push') ? [1] : [];
        expect(await runStatements(why)).toEqual(statements);
      };
      const PRICES = { a: 1, b: 1, late: 2 };
      const CENTS = { a: 100, b: 100, late: 200 };

      interface Message {
        readonly name: string;
        readonly operations: readonly AnyMongoMigrationOperation[];
        readonly later?: readonly AnyMongoMigrationOperation[];
        readonly steps: readonly ((why: string | undefined) => Promise<void>)[];
        readonly left: Record<string, Record<string, number>>;
      }
      const MESSAGES: readonly Message[] = [
        {
          name: 'a statement',
          operations: [OUT, UNIQUE_N, TO_CENTS],
          steps: [
            stopWrites,
            bringUpToDate,
            async () => {
              await db()
                .collection('orders')
                .updateMany({}, { $mul: { price: 100 } });
            },
            tell,
          ],
          left: { copies: PRICES, orders: CENTS },
        },
        {
          name: '--to',
          operations: [OUT, UNIQUE_N],
          later: [TO_CENTS],
          steps: [
            stopWrites,
            bringUpToDate,
            async () => {
              expect(
                await run([OUT, UNIQUE_N], { later: [TO_CENTS], onlyFirst: true }),
              ).toBeUndefined();
            },
          ],
          left: { copies: PRICES, orders: CENTS },
        },
        {
          name: 'a removal by hand, after a copy that has not run',
          operations: [OUT, UNIQUE_N, SECOND, drop],
          steps: [
            stopWrites,
            bringUpToDate,
            async () => {
              await db()
                .collection('orders')
                .aggregate([{ $out: 'second' }])
                .toArray();
            },
            tell,
            async () => {
              await db().dropCollection('orders');
            },
          ],
          left: { copies: PRICES, second: PRICES, orders: {} },
        },
      ];

      it.each(
        MESSAGES.flatMap((message) =>
          Array.from({ length: message.steps.length + 1 }, (_, done) => ({ ...message, done })),
        ),
      )(
        'loses nothing with $name after $done steps',
        async ({ operations, later, steps, left, done }) => {
          await db()
            .collection('orders')
            .updateMany({}, { $set: { price: 1 } });
          await stop(operations, { later });
          await insert('orders', { code: 'late', price: 2 });
          let stopped = await run(operations, { later });
          expect(stopped).toMatchObject(BEHIND);

          for (const step of steps.slice(0, done)) await step(stopped?.why);
          stopped = await run(operations, { later });
          if (stopped !== undefined) {
            expect(stopped).toMatchObject(BEHIND);
            const why = stopped.why ?? '';
            const isStatement = (number: number) =>
              new RegExp(`^  ${number}\\. Only after step`, 'm').test(why);
            const [, goOnAt] = why.match(/go on at step (\d+)/) ?? [];
            expect(goOnAt === undefined || isStatement(Number(goOnAt))).toBe(true);
            const told = steps.indexOf(tell);
            const from = goOnAt !== undefined && done === told ? told : 0;
            for (const step of steps.slice(from)) await step(why);
            stopped = await run(operations, { later });
          }

          expect(stopped).toBeUndefined();
          for (const [collection, prices] of Object.entries(left)) {
            expect({
              collection,
              prices: Object.fromEntries(
                (await documents(collection)).map(({ code, price }) => [code, price]),
              ),
            }).toEqual({ collection, prices });
          }
        },
      );

      it('says which statement is missing when the source is emptied before it was run', async () => {
        const operations = [
          OUT,
          UNIQUE_N,
          createIndex('others', [{ field: 'n', direction: 1 }]),
          SECOND,
          drop,
        ];
        await stop(operations);
        expect(await run(operations)).toMatchObject(BEHIND);
        await db()
          .collection('orders')
          .aggregate([{ $out: 'second' }])
          .toArray();
        await db().dropCollection('orders');

        const stopped = await run(operations);
        expect(stopped).toMatchObject({ meta: { reason: 'copySourceEmpty' } });
        expect(stopped?.why).toMatch(
          /^If you have made the copy of data_transform.copy orders by hand/,
        );
        expect(await runStatements(stopped?.why?.split('Otherwise:')[0])).toEqual([1]);
        expect(await run(operations)).toBeUndefined();
        expect(await codes('second')).toEqual(['a', 'b']);
      });
    });

    it('names the migration that stopped when the next run begins with another one', async () => {
      await stop([OUT, increment('copies'), UNIQUE_N, drop]);
      await db()
        .collection<{ _id: string }>('prisma_signatures')
        .updateOne(
          { _id: APP_SPACE_ID },
          { $set: { 'unfinishedMigration.migration.name': '000_before' } },
        );

      const stopped = await run([increment('orders')]);

      expect(stopped?.message).toContain(
        'migration "000_before" is unfinished, but this run begins with "001_change"',
      );
      expect(stopped?.why).toContain('\n     prisma db migrate --to 000_before\n');
      expect(stopped?.why).toContain(
        'Then do to the documents you copied, and only to these, what data_transform.increment copies did to the copy, with the same filter.',
      );
      expect(stopped?.why).not.toContain('Put the operation back');
      expect(stopped?.why?.indexOf('Compare orders with copies')).toBeLessThan(
        stopped?.why?.indexOf('Run the db migrate that stopped again') ?? -1,
      );
    });

    describe('when the operation that removes documents is in the next migration', () => {
      it('finishes the first alone, and then multiplies every price once', async () => {
        const operations = [OUT, UNIQUE_N];
        const later = [
          dataTransform('to cents', {
            run: () => rawUpdateMany('orders', {}, { $mul: { price: 100 } }),
          }),
        ];
        await db()
          .collection('orders')
          .updateMany({}, { $set: { price: 1 } });
        await stop(operations, { later });
        await insert('orders', { code: 'late', price: 2 });

        const stopped = await run(operations, { later });
        expect(stopped).toMatchObject(BEHIND);
        expect(stopped?.why).toContain('\n     prisma db migrate --to 001_change\n');
        expect(stopped?.why).not.toContain('$push');

        const missing = await db().collection('orders').findOne({ code: 'late' });
        await db()
          .collection('copies')
          .insertOne({ ...missing });
        expect(await run(operations, { later, onlyFirst: true })).toBeUndefined();
        expect(await run(operations, { later })).toBeUndefined();
        expect((await documents('orders')).map(({ price }) => price)).toEqual([100, 100, 200]);
        expect((await documents('copies')).map(({ price }) => price)).toEqual([1, 1, 2]);
      });

      it('finishes the first alone, and then drops the source', async () => {
        const later = [drop];
        await stop([OUT, UNIQUE_N], { later });
        await late();

        expect((await run([OUT, UNIQUE_N], { later }))?.why).toContain(
          '\n     prisma db migrate --to 001_change\n',
        );
        const missing = await db().collection('orders').findOne({ code: 'late' });
        await db()
          .collection('copies')
          .insertOne({ ...missing });
        expect(await run([OUT, UNIQUE_N], { later, onlyFirst: true })).toBeUndefined();
        expect(await run([OUT, UNIQUE_N], { later })).toBeUndefined();
        expect({ copies: await codes('copies'), orders: await codes('orders') }).toEqual({
          copies: ['a', 'b', 'late'],
          orders: [],
        });
      });

      it('finishes a copy that has not run with the first, and then drops the source', async () => {
        const operations = [OUT, UNIQUE_N, copyOut('orders', 'second')];
        const later = [drop];
        await stop(operations, { later });
        await late();

        const stopped = await run(operations, { later });
        expect(stopped?.why).toMatch(/^An earlier run finished/);
        expect(stopped?.why).not.toContain('undefined');
        expect(stopped?.why).toContain('\n     prisma db migrate --to 001_change\n');

        await db()
          .collection('orders')
          .aggregate([{ $merge: 'copies' }])
          .toArray();
        expect(await run(operations, { later, onlyFirst: true })).toBeUndefined();
        expect(await run(operations, { later })).toBeUndefined();
        for (const copy of ['copies', 'second']) {
          expect(await codes(copy)).toEqual(['a', 'b', 'late']);
        }
        expect(await codes('orders')).toEqual([]);
      });

      it('names a removal of the first migration before one of the next', async () => {
        const operations = [OUT, UNIQUE_N, deletes(true)];
        await stop(operations, { later: [drop] });

        const stopped = await run(operations, { later: [drop] });
        expect(stopped?.why).toContain('Delete from orders the documents');
        expect(stopped?.why).not.toContain('--to');
      });
    });

    it('makes a copy again that somebody dropped by hand, with the statement of the message', async () => {
      const operations = [
        OUT,
        createIndex('copies', [{ field: 'code', direction: 1 }]),
        UNIQUE_N,
        drop,
      ];
      await stop(operations);
      await db().dropCollection('copies');

      const stopped = await run(operations);
      expect(stopped).toMatchObject({ meta: { reason: 'collectionsReplaced' } });
      const [, hash] =
        stopped?.why?.match(/"unfinishedMigration.operations": { hash: "(\w+)" }/) ?? [];
      await db()
        .collection<{
          _id: string;
          unfinishedMigration: { operations: { hash: string }[]; collections: { name: string }[] };
        }>('prisma_signatures')
        .updateOne(
          { _id: APP_SPACE_ID },
          {
            $pull: {
              'unfinishedMigration.operations': { hash: hash ?? expect.fail(stopped?.why) },
              'unfinishedMigration.collections': { name: 'copies' },
            },
          },
        );

      expect(await run(operations)).toBeUndefined();
      expect(await codes('copies')).toEqual(['a', 'b']);
      expect(await db().collection('copies').indexes()).toHaveLength(2);
    });

    it('says at a stop to repair a repeated copy in both collections, and which writes to stop, and ends when that is done', async () => {
      await insert('orders', { code: 'a' });
      const operations = [
        MERGE,
        createIndex('copies', [{ field: 'code', direction: 1 }], { unique: true }),
        renameCollection('orders', 'orders_old'),
        dropCollection('orders_old'),
      ];

      const stopped = await run(operations);

      expect(stopped).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      expect(stopped?.why).toContain(
        `Before you run the command again:\n\n  1. Stop the writes to orders: ${operations[3]?.id} is still to drop it.`,
      );
      expect(stopped?.why).toContain(
        '  2. Make every repair of a document in orders and in copies.',
      );

      const duplicate =
        (await db().collection('orders').findOne({ code: 'a' })) ?? expect.fail('no duplicate');
      for (const collection of ['orders', 'copies']) {
        await db().collection(collection).deleteOne({ _id: duplicate._id });
      }
      expect(await run(operations)).toBeUndefined();
      expect(await codes('copies')).toEqual(['a', 'b']);
    });

    it('says to keep a source that the run still gives a validator, and goes on when it is empty', async () => {
      const operations = [
        OUT,
        collMod('orders', { validator: { $jsonSchema: { bsonType: 'object' } } }),
        UNIQUE_N,
        drop,
      ];
      await stop(operations);

      const stopped = await run(operations);
      expect(stopped).toMatchObject(BEHIND);
      expect(stopped?.why).toContain('Keep the empty collection');

      await db().collection('orders').deleteMany({});
      expect(await run(operations)).toBeUndefined();
      expect(await codes('copies')).toEqual(['a', 'b']);
    });

    it('goes on after a rebuild when the next migration cleans up under the same name', async () => {
      const operations = [OUT, drop, renameCollection('copies', 'orders'), UNIQUE_N];
      const later = [deletes(true)];
      await stop(operations, { later });

      expect(await run(operations, { later })).toBeUndefined();

      expect(await codes('orders')).toEqual([]);
    });

    it.each([
      ['taken out', []],
      ['edited', [copyOut('orders', 'elsewhere')]],
    ])('stops when the finished $out was %s', async (_name, instead) => {
      await stop([OUT, UNIQUE_N, drop]);

      expect(await run([...instead, UNIQUE_N, drop])).toMatchObject({
        meta: { reason: 'operationGone', databaseUnchanged: true },
      });
    });

    it('stops at a $merge whose check finds documents when it must not run again, and goes on once they are copied', async () => {
      const operations = [checked({ $merge: 'copies' }), increment('copies'), UNIQUE_N];
      await stop(operations);
      await late();

      const stopped = await run(operations);
      expect(stopped).toMatchObject({
        meta: { reason: 'copyLeftUndone', databaseUnchanged: true },
      });

      const missing = await db().collection('orders').findOne({ code: 'late' });
      await db()
        .collection('copies')
        .insertOne({ ...missing, n: 1 });
      expect(await run(operations)).toBeUndefined();
      expect((await documents('copies')).map(({ n }) => n)).toEqual([1, 1, 1]);
    });
  });

  describe('that copied values out of a collection before the stop', () => {
    const COPY_ITEMS = dataTransform('copy items', {
      run: () =>
        rawAggregate('orders', [
          { $match: { items: { $exists: true } } },
          { $project: { items: 1 } },
          { $out: 'order_items' },
        ]),
    });
    const lateOrder = () => insert('orders', { items: ['late'] });
    const copyByHand = async () => {
      for (const order of await db()
        .collection('orders')
        .find({ items: { $exists: true } })
        .toArray()) {
        await db()
          .collection('order_items')
          .replaceOne({ _id: order._id }, order, { upsert: true });
      }
    };
    const removeByHand = () =>
      db()
        .collection('orders')
        .updateMany({}, { $unset: { items: '' } });
    const items = async () => (await documents('order_items')).map((each) => each['items']);

    beforeEach(async () => {
      await insert('orders', { items: ['a'] });
    });

    it('stops before the values are removed, and goes on when they were by hand', async () => {
      const operations = [COPY_ITEMS, UNIQUE_N, unsetField('orders', 'items')];
      await stop(operations);
      await lateOrder();

      expect(await run(operations)).toMatchObject({ meta: { reason: 'copyBehind' } });
      expect(await documents('orders')).toEqual([{ items: ['a'] }, { items: ['late'] }]);

      await copyByHand();
      await removeByHand();
      expect(await run(operations)).toBeUndefined();
      expect(await items()).toEqual([['a'], ['late']]);
    });

    it('names a change of the collection that comes before the removal, and goes on when both were made by hand', async () => {
      const change = fillField({ collection: 'orders', field: 'n', value: 1 });
      const removal = unsetField('orders', 'items');
      const operations = [COPY_ITEMS, UNIQUE_N, change, removal];
      await stop(operations);
      await lateOrder();

      const stopped = await run(operations);
      expect(stopped).toMatchObject({ meta: { reason: 'copyBehind' } });
      expect(stopped?.why).toContain(
        `Make by hand, only once, what ${change.id} (operation 3 of 4 in migration.ts) would do.`,
      );
      expect(stopped?.why).not.toContain('$push');

      await copyByHand();
      await db()
        .collection('orders')
        .updateMany({}, { $set: { n: 1 } });
      await removeByHand();
      expect(await run(operations)).toBeUndefined();
      expect(await items()).toEqual([['a'], ['late']]);
      expect(await documents('orders')).toEqual([{ n: 1 }, { n: 1 }]);
    });

    it('stops before a $rename written by hand that would overwrite a copied value', async () => {
      const rename = (filter: Record<string, unknown>) =>
        dataTransform('rename lines', {
          run: () => rawUpdateMany('orders', filter, { $rename: { lines: 'items' } }),
        });
      await stop([COPY_ITEMS, UNIQUE_N, rename({ lines: { $exists: true } })]);
      await insert('orders', { items: ['late'], lines: ['new'] });

      const stopped = await run([COPY_ITEMS, UNIQUE_N, rename({ lines: { $exists: true } })]);
      expect(stopped).toMatchObject({ meta: { reason: 'copyBehind' } });

      await copyByHand();
      await db()
        .collection('orders')
        .updateMany({ lines: { $exists: true } }, { $rename: { lines: 'items' } });
      expect(await runStatements(stopped?.why)).toEqual([1]);
      expect(
        await run([COPY_ITEMS, UNIQUE_N, rename({ lines: { $exists: true } })]),
      ).toBeUndefined();
      expect(await items()).toEqual([['a'], ['late']]);
    });
  });

  describe('that replaces two indexes under their names, from an ops.json that 8.0.1 wrote', () => {
    const operations: readonly AnyMongoMigrationOperation[] = JSON.parse(
      readFileSync(
        join(import.meta.dirname, 'fixtures/stored-by-release/8.0.1-replaced-indexes/ops.json'),
        'utf-8',
      ),
    );
    const indexes = async () =>
      (await db().collection('orders').indexes()).map(({ name, unique = false }) => [name, unique]);
    const BOTH_NEW = [
      ['_id_', false],
      ['a_1', true],
      ['b_1', true],
    ];
    const repair = () =>
      db()
        .collection('orders')
        .updateOne({ a: '1' }, { $set: { b: 'y' } });

    beforeEach(async () => {
      await insert('orders', { a: '1', b: 'x' }, { a: '2', b: 'x' });
      await db().collection('orders').createIndex({ a: 1 });
      await db().collection('orders').createIndex({ b: 1 });
    });

    it('goes on at the second create once its duplicate is gone', async () => {
      expect(await run(operations)).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: expect.stringContaining('b_1'),
      });
      await repair();

      expect(await run(operations)).toBeUndefined();

      expect(await indexes()).toEqual(BOTH_NEW);
    });

    it('says how to go on when 8.0.1 stopped there, and goes on when that is done', async () => {
      await run(operations);
      await db()
        .collection<{ _id: string }>('prisma_signatures')
        .updateOne({ _id: APP_SPACE_ID }, { $unset: { unfinishedMigration: '' } });
      await repair();

      const stopped = await run(operations);
      expect(stopped).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        message: expect.stringContaining('index a_1 on orders is not the one it drops'),
      });
      const [, collection = '', index = ''] =
        stopped?.why?.match(/db\.getCollection\("(\w+)"\)\.dropIndex\("(\w+)"\)/) ?? [];
      await db().collection(collection).dropIndex(index);

      expect(await run(operations)).toBeUndefined();

      expect(await indexes()).toEqual(BOTH_NEW);
    });
  });

  it('names a collection that may have another name when an operation finds none', async () => {
    const stopped = await run([
      { ...collMod('missing', { validator: {} }), precheck: [], postcheck: [] },
    ]);

    expect(stopped?.why).toContain('it may have another name now');
  });

  it('multiplies every price exactly once when the user follows the message', async () => {
    await db().createCollection('prices', {
      validator: {
        $jsonSchema: {
          required: ['price'],
          properties: { _id: {}, price: { bsonType: 'number' } },
          additionalProperties: false,
        },
      },
    });
    await insert('prices', { price: 1 }, { price: 2 });
    const COPY_PRICES = copyOut('prices', 'prices_before');
    const toCents = (filter: Record<string, unknown>, update: Record<string, unknown>) =>
      dataTransform('to cents', { run: () => rawUpdateMany('prices', filter, update) });
    const everyTime = toCents({ price: { $exists: true } }, { $mul: { price: 100 } });
    await stop([COPY_PRICES, UNIQUE_N, everyTime]);
    await insert('prices', { price: 3 });

    const stopped = await run([COPY_PRICES, UNIQUE_N, everyTime]);

    expect(stopped).toMatchObject({ meta: { reason: 'copyBehind', databaseUnchanged: true } });
    expect(stopped?.why).not.toContain('filter');

    const late = await db().collection('prices').findOne({ price: 3 });
    await db()
      .collection('prices_before')
      .insertOne({ ...late });
    await db()
      .collection('prices')
      .updateMany({}, { $mul: { price: 100 } });
    const again = await run([COPY_PRICES, UNIQUE_N, everyTime]);
    expect(again?.why).toBe(stopped?.why);
    expect(await runStatements(again?.why)).toEqual([1]);
    expect(await runStatements(again?.why)).toEqual([0]);
    expect(await run([COPY_PRICES, UNIQUE_N, everyTime])).toBeUndefined();

    expect((await documents('prices')).map(({ price }) => price)).toEqual([100, 200, 300]);
    expect((await documents('prices_before')).map(({ price }) => price)).toEqual([1, 2, 3]);
    const updated = await db()
      .collection('prices')
      .updateMany({}, { $inc: { price: 1 } });
    expect(updated.modifiedCount).toBe(3);
  });

  it.each([
    ['$out', { $out: 'prices_before' }],
    ['$merge', { $merge: 'prices_before' }],
  ])(
    'keeps the old prices in a %s copy when the migration has changed the source since',
    async (_name, stage) => {
      await insert('prices', { price: 1, old: true }, { price: 2, old: true });
      const operations = [
        dataTransform('copy prices', { run: () => rawAggregate('prices', [stage]) }),
        UNIQUE_N,
        dataTransform('to cents', {
          run: () => rawUpdateMany('prices', {}, { $mul: { price: 100 } }),
        }),
        createIndex('others', [{ field: 'n', direction: 1 }], { unique: true }),
        unsetField('prices', 'old'),
      ];
      await insert('others', { n: 1 }, { n: 1 });
      await stop(operations);
      const first = await run(operations);
      if (first?.meta?.['reason'] === 'copyBehind') {
        await db()
          .collection('prices')
          .updateMany({}, { $mul: { price: 100 } });
        expect(await runStatements(first.why)).toEqual([1]);
      }
      await db().collection('others').deleteOne({ n: 1 });

      const stopped = await run(operations);

      expect((await documents('prices_before')).map(({ price }) => price)).toEqual([1, 2]);
      expect(stopped).toMatchObject({ meta: { reason: 'copyBehind' } });
      expect(stopped?.why).toContain(
        'What data_transform.to cents has changed in prices since is not newer: leave the old values in the copy.',
      );
      await db()
        .collection('prices')
        .updateMany({}, { $unset: { old: '' } });
      expect(await run(operations)).toBeUndefined();
      expect((await documents('prices_before')).map(({ price }) => price)).toEqual([1, 2]);
      expect((await documents('prices')).map(({ price }) => price)).toEqual([100, 200]);
    },
  );

  it.each([
    ['$merge', { $merge: 'prices_before' }, []],
    ['$out', { $out: 'prices_before' }, []],
    [
      '$merge, and the user put a validator change before the update',
      { $merge: 'prices_before' },
      [
        collMod('prices', {
          validator: { $jsonSchema: { properties: { price: { maximum: 500_000 } } } },
        }),
      ],
    ],
  ])(
    'keeps the old prices in a copy when an update of the source stopped half way: %s',
    async (_name, stage, inserted) => {
      await insert('prices', { price: 1 }, { price: 2 }, { price: 1000 });
      const TO_CENTS = dataTransform('to cents', {
        run: () => rawUpdateMany('prices', {}, { $mul: { price: 100 } }),
      });
      const COPY = dataTransform('copy prices', { run: () => rawAggregate('prices', [stage]) });
      const operations = [COPY, ...inserted, TO_CENTS];
      await db().command({
        collMod: 'prices',
        validator: { $jsonSchema: { properties: { price: { maximum: 5000 } } } },
      });
      expect((await run([COPY, TO_CENTS]))?.code).toBe('MIGRATION.EXECUTION_FAILED');
      expect((await documents('prices')).map(({ price }) => price)).toEqual([100, 200, 1000]);

      const stopped = await run(operations);

      expect(stopped).toMatchObject({ meta: { reason: 'copyBehind' } });
      expect(stopped?.why).toContain(
        `${TO_CENTS.id} may have changed a part of prices before the stop, which is not newer either.`,
      );
      expect(stopped?.why).toContain('leave those as they are');
      await db()
        .collection('prices')
        .updateMany({ price: 1000 }, { $mul: { price: 100 } }, { bypassDocumentValidation: true });
      expect(await runStatements(stopped?.why)).toEqual([1]);
      expect(await run(operations)).toBeUndefined();
      expect((await documents('prices_before')).map(({ price }) => price)).toEqual([1, 2, 1000]);
      expect((await documents('prices')).map(({ price }) => price)).toEqual([100, 200, 100000]);
    },
  );

  it('names a change made by hand that its check shows at the next stop', async () => {
    await insert('prices', { price: '1', old: true });
    const cast = dataTransform('cast price', {
      check: {
        source: () => rawAggregate('prices', [{ $match: { price: { $type: 'string' } } }]),
      },
      run: () => rawUpdateMany('prices', {}, [{ $set: { price: { $toInt: '$price' } } }]),
    });
    const operations = [
      copyOut('prices', 'prices_before'),
      UNIQUE_N,
      cast,
      unsetField('prices', 'old'),
    ];
    await stop(operations);
    expect((await run(operations))?.why).toContain(`the change of ${cast.id}`);
    await db()
      .collection('prices')
      .updateMany({}, [{ $set: { price: { $toInt: '$price' } } }]);

    const stopped = await run(operations);

    expect(stopped?.why).toContain(`What ${cast.id} has changed in prices since is not newer`);
    await db()
      .collection('prices')
      .updateMany({}, { $unset: { old: '' } });
    expect(await run(operations)).toBeUndefined();
    expect(await documents('prices_before')).toEqual([{ price: '1', old: true }]);
  });

  it('skips an update that the record says was made by hand also when the run stops before it once more', async () => {
    await insert('prices', { price: 1 });
    const operations = [
      copyOut('prices', 'prices_before'),
      UNIQUE_N,
      renameCollection('duplicates', 'singles'),
      createIndex('others', [{ field: 'n', direction: 1 }], { unique: true }),
      dataTransform('to cents', {
        run: () => rawUpdateMany('prices', {}, { $mul: { price: 100 } }),
      }),
      increment('singles'),
    ];
    await insert('others', { n: 1 }, { n: 1 });
    expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
    await letFinish();
    const stopped = await run(operations);
    await db()
      .collection('prices')
      .updateMany({}, { $mul: { price: 100 } });
    expect(await runStatements(stopped?.why)).toEqual([1]);

    expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
    expect(await recorded()).toEqual([
      operations[0]?.id,
      UNIQUE_N.id,
      operations[2]?.id,
      operations[4]?.id,
    ]);
    await db().collection('others').deleteOne({ n: 1 });
    expect(await run(operations)).toBeUndefined();

    expect(await documents('prices')).toEqual([{ price: 100 }]);
    expect((await documents('singles')).map(({ n }) => n).sort()).toEqual([1, 2]);
  });

  it('finishes a rebuild in the order the skill recommends when a duplicate stops the copy itself', async () => {
    await insert('orders', { code: 'x' }, { code: 'x' });
    const operations = [
      createCollection('orders_new', {
        validator: { $jsonSchema: { bsonType: 'object', required: ['code'] } },
      }),
      createIndex('orders_new', [{ field: 'code', direction: 1 }], { unique: true }),
      dataTransform('fill orders_new', {
        run: () => rawAggregate('orders', [{ $merge: 'orders_new' }]),
      }),
      dropCollection('orders'),
      renameCollection('orders_new', 'orders'),
    ];
    expect(await run(operations)).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
    await db()
      .collection('orders')
      .updateOne({ code: 'x' }, { $set: { code: 'y' } });
    await insert('orders', { code: 'late' });

    expect(await run(operations)).toBeUndefined();

    expect((await documents('orders')).map(({ code }) => code).sort()).toEqual(['late', 'x', 'y']);
    expect(await db().collection('orders').indexes()).toHaveLength(2);
  });
});
