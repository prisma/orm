import {
  AggregateWireCommand,
  type AnyMongoDmlWireCommand,
  DeleteManyWireCommand,
  DeleteOneWireCommand,
  FindOneAndDeleteWireCommand,
  FindOneAndUpdateWireCommand,
  InsertManyWireCommand,
  InsertOneWireCommand,
  UpdateManyWireCommand,
  UpdateOneWireCommand,
} from '@internal/mongo-wire';
import { type Collection, type Document, MongoError, MongoServerError } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoRuntimeDriver from '../src/exports/runtime';
import {
  collect,
  dbName,
  delayAnswersTo,
  loseConnectionOn,
  type ObservedDriver,
  observedDriver,
  run,
  secondCopyOfMongodb,
  startReplicaSet,
} from './transaction-fixtures';

let replSet: MongoMemoryReplSet;
let observed: ObservedDriver;
let items: Collection<Document>;

beforeAll(async () => {
  replSet = await startReplicaSet();
});

afterAll(async () => {
  await replSet?.stop();
});

beforeEach(async () => {
  observed = await observedDriver(replSet.getUri());
  items = observed.client.db(dbName).collection('items');
  await items.deleteMany({});
  await items.createIndex({ k: 1 }, { unique: true });
  observed.sent.length = 0;
});

afterEach(async () => {
  try {
    expect(observed.unendedSessions()).toEqual([]);
  } finally {
    await observed.close();
  }
});

const insert = (k: unknown) => new InsertOneWireCommand('items', { k });
const increment = (k: unknown) => new UpdateOneWireCommand('items', { k }, { $inc: { n: 1 } });
const readAll = () => new AggregateWireCommand('items', [{ $sort: { k: 1 } }]);
const unknownStage = () => new AggregateWireCommand('items', [{ $nope: 1 }]);
async function seed(count: number) {
  await items.insertMany(Array.from({ length: count }, (_, k) => ({ k, n: 0 })));
  observed.sent.length = 0;
}

describe('requests in one transaction', () => {
  it('sends ten first statements one after another, in the order they arrive', async () => {
    const transaction = await observed.driver.beginTransaction();

    await Promise.all(Array.from({ length: 10 }, (_, k) => run(transaction, insert(k))));
    await transaction.commit();

    expect(
      await items
        .find()
        .sort({ $natural: 1 })
        .map(({ k }) => k)
        .toArray(),
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('completes a write inside a loop over a stream of several batches', async () => {
    await seed(250);
    const transaction = await observed.driver.beginTransaction();

    let rows = 0;
    for await (const { k } of transaction.execute<Document>(readAll())) {
      rows++;
      await run(transaction, increment(k));
    }
    await transaction.commit();

    expect(rows).toBe(250);
    expect(await items.countDocuments({ n: 1 })).toBe(250);
    expect(observed.sent.filter((name) => name === 'getMore').length).toBeGreaterThan(0);
  });

  it('closes the cursor of a stream that is stopped early, and goes on', async () => {
    await seed(250);
    const transaction = await observed.driver.beginTransaction();

    for await (const _ of transaction.execute(readAll())) break;
    await run(transaction, increment(1));
    await transaction.commit();

    expect(observed.sent).toEqual(['aggregate', 'killCursors', 'update', 'commitTransaction']);
    expect(await items.countDocuments({ n: 1 })).toBe(1);
  });

  it('waits for the cursor of a stream that is stopped early, before it sends the next request', async () => {
    await seed(250);
    const transaction = await observed.driver.beginTransaction();
    observed.client.on('commandSucceeded', ({ commandName }) => {
      if (commandName === 'killCursors') observed.sent.push('killCursors answered');
    });
    await delayAnswersTo(observed.client, 'killCursors', 1, 1500);
    observed.sent.length = 0;

    for await (const _ of transaction.execute(readAll())) break;
    await run(transaction, increment(1));
    await transaction.commit();

    expect(observed.sent).toEqual([
      'aggregate',
      'killCursors',
      'killCursors answered',
      'update',
      'commitTransaction',
    ]);
    expect(await items.countDocuments({ n: 1 })).toBe(1);
  });

  it.each(['commit', 'rollback'] as const)('closes an open cursor after the %s', async (end) => {
    await seed(250);
    const killed: unknown[] = [];
    observed.client.on('commandSucceeded', ({ commandName, reply }) => {
      if (commandName === 'killCursors') killed.push(reply);
    });
    const transaction = await observed.driver.beginTransaction();
    const rows = transaction.execute(readAll())[Symbol.asyncIterator]();
    await rows.next();

    await transaction[end]();

    await expect(collect({ [Symbol.asyncIterator]: () => rows })).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_CLOSED',
    });
    expect(observed.sent).toEqual([
      'aggregate',
      end === 'commit' ? 'commitTransaction' : 'abortTransaction',
      'killCursors',
    ]);
    expect(killed).toMatchObject([{ cursorsKilled: [expect.anything()] }]);
  });

  it('aborts first after a failure, and does not wait long to close the open cursors', async () => {
    await seed(250);
    const transaction = await observed.driver.beginTransaction();
    const streams = [1, 2].map(() => transaction.execute(readAll())[Symbol.asyncIterator]());
    for (const stream of streams) await stream.next();
    await delayAnswersTo(observed.client, 'killCursors', 2, 4000);
    observed.sent.length = 0;

    const start = performance.now();
    await expect(run(transaction, unknownStage())).rejects.toThrow(/nope/);

    expect(performance.now() - start).toBeLessThan(3000);
    expect(observed.sent).toEqual(['aggregate', 'abortTransaction', 'killCursors', 'killCursors']);
  });

  it('sends statements that arrived before the commit, and commits them', async () => {
    const transaction = await observed.driver.beginTransaction();
    const writes = [run(transaction, insert(1)), run(transaction, insert(2))];

    await transaction.commit();
    await Promise.all(writes);

    expect(await items.countDocuments()).toBe(2);
  });

  it('refuses the commit when a statement that arrived before it fails', async () => {
    await seed(1);
    const transaction = await observed.driver.beginTransaction();
    const writes = Promise.allSettled([run(transaction, insert(5)), run(transaction, insert(0))]);

    await expect(transaction.commit()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: { code: 11000 },
    });
    expect((await writes).map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect(await items.countDocuments()).toBe(1);
  });
});

describe('every command', () => {
  const commands: Record<string, () => AnyMongoDmlWireCommand> = {
    insertOne: () => insert(100),
    insertMany: () => new InsertManyWireCommand('items', [{ k: 100 }, { k: 101 }]),
    updateOne: () => increment(1),
    updateMany: () => new UpdateManyWireCommand('items', {}, { $inc: { n: 1 } }),
    deleteOne: () => new DeleteOneWireCommand('items', { k: 1 }),
    deleteMany: () => new DeleteManyWireCommand('items', {}),
    findOneAndUpdate: () =>
      new FindOneAndUpdateWireCommand('items', { k: 1 }, { $inc: { n: 1 } }, false),
    findOneAndDelete: () => new FindOneAndDeleteWireCommand('items', { k: 1 }),
  };

  it.each(Object.entries(commands))('%s is undone by a rollback', async (_name, command) => {
    await seed(3);
    const before = await items.find().toArray();
    const transaction = await observed.driver.beginTransaction();

    await run(transaction, command());
    const inside = await run(transaction, readAll());
    const outside = await items.find().toArray();
    await transaction.rollback();

    expect(inside).not.toEqual(before);
    expect(outside).toEqual(before);
    expect(await items.find().toArray()).toEqual(before);
  });
});

describe('a statement that fails after it was sent', () => {
  it.each([
    ['a duplicate key, which the server ends the transaction for', () => insert(0), 11000],
    ['an unknown stage, which the server does not', unknownStage, 40324],
  ])('ends the transaction: %s', async (_name, failing, code) => {
    await seed(2);
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, increment(1));

    const failure = await run(transaction, failing()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MongoServerError);
    expect(failure).toMatchObject({ code });
    expect((await items.updateOne({ k: 1 }, { $inc: { n: 10 } })).modifiedCount).toBe(1);

    observed.sent.length = 0;
    const rolledBack = { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: failure };
    await expect(run(transaction, insert(9))).rejects.toMatchObject(rolledBack);
    await expect(transaction.commit()).rejects.toMatchObject(rolledBack);
    expect(observed.sent).toEqual([]);
    expect(await items.find({}, { projection: { _id: 0 } }).toArray()).toEqual([
      { k: 0, n: 0 },
      { k: 1, n: 10 },
    ]);
  });

  it('refuses the next batch of an open stream', async () => {
    await seed(250);
    const transaction = await observed.driver.beginTransaction();
    const read = async () => {
      for await (const { k } of transaction.execute<Document>(readAll())) {
        if (k === 0) await run(transaction, insert(0)).catch(() => undefined);
      }
    };

    await expect(read()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: { code: 11000 },
    });
    await transaction.rollback();
  });

  it('ends the transaction for an error it does not recognise', async () => {
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, insert(1));
    const [session] = observed.unendedSessions();
    await session?.endSession();

    const failure = await run(transaction, insert(2)).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: 'MongoExpiredSessionError' });
    await expect(transaction.commit()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: failure,
    });
  });
});

describe('a statement that fails before anything is sent', () => {
  const circular: Record<string, unknown> = {};
  circular['self'] = circular;
  const circularCollation = Object.assign({ locale: 'en' }, { self: circular });

  it.each<[string, () => AnyMongoDmlWireCommand]>([
    ['a document that is not BSON', () => insert(circular)],
    ['one of several documents', () => new InsertManyWireCommand('items', [{ k: 7 }, circular])],
    ['a filter', () => new DeleteOneWireCommand('items', circular)],
    ['an update', () => new UpdateOneWireCommand('items', {}, { $set: circular })],
    ['an update pipeline', () => new UpdateOneWireCommand('items', {}, [{ $set: circular }])],
    ['a read pipeline', () => new AggregateWireCommand('items', [{ $match: circular }])],
    [
      'the collation of a delete',
      () => new DeleteManyWireCommand('items', {}, { collation: circularCollation }),
    ],
    [
      'the collation of a read',
      () => new AggregateWireCommand('items', [], { collation: circularCollation }),
    ],
    ['an update without operators', () => new UpdateOneWireCommand('items', {}, { n: 1 })],
    ['an insert of no documents', () => new InsertManyWireCommand('items', [])],
  ])('leaves the transaction open: %s', async (_name, refused) => {
    const transaction = await observed.driver.beginTransaction();

    await expect(run(transaction, refused())).rejects.toThrow();
    expect(observed.sent).toEqual([]);
    await run(transaction, insert(1));
    await expect(run(transaction, refused())).rejects.toThrow();
    await transaction.commit();

    expect(await items.countDocuments()).toBe(1);
  });
});

describe('ending a transaction', () => {
  it('sends nothing for a transaction without statements', async () => {
    await (await observed.driver.beginTransaction()).commit();
    await (await observed.driver.beginTransaction()).rollback();

    expect(observed.sent).toEqual([]);
  });

  it('does nothing on rollback() after a commit or a rollback', async () => {
    const committed = await observed.driver.beginTransaction();
    await run(committed, insert(1));
    await committed.commit();
    await committed.rollback();
    const aborted = await observed.driver.beginTransaction();
    await run(aborted, insert(2));
    await aborted.rollback();
    await aborted.rollback();

    expect(await items.countDocuments()).toBe(1);
  });

  it('never sends a statement that arrives after the commit', async () => {
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, insert(1));
    await transaction.commit();

    const closed = { code: 'RUNTIME.TRANSACTION_CLOSED' };
    await expect(run(transaction, insert(2))).rejects.toMatchObject(closed);
    await expect(transaction.commit()).rejects.toMatchObject(closed);
    expect(await items.countDocuments()).toBe(1);
  });

  it('says that nothing was stored when the server ended the transaction at its time limit', async () => {
    await seed(1);
    const limit = (seconds: number) =>
      observed.client
        .db('admin')
        .command({ setParameter: 1, transactionLifetimeLimitSeconds: seconds });
    await limit(1);
    const transaction = await observed.driver.beginTransaction();
    try {
      await run(transaction, increment(0));
      await items.updateOne({ k: 0 }, { $inc: { n: 10 } });
    } finally {
      await limit(60);
    }

    await expect(transaction.commit()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: { codeName: 'NoSuchTransaction' },
    });
    expect(await items.findOne({ k: 0 })).toMatchObject({ n: 10 });
  });
});

describe('a value that is not BSON, after the transaction ended', () => {
  const circular: Record<string, unknown> = {};
  circular['self'] = circular;
  const refused: [string, () => AnyMongoDmlWireCommand][] = [
    ['a write', () => insert(circular)],
    ['a read', () => new AggregateWireCommand('items', [{ $match: circular }])],
  ];

  it.each(refused)('says that the transaction is closed: %s', async (_name, command) => {
    const transaction = await observed.driver.beginTransaction();
    await transaction.commit();

    await expect(run(transaction, command())).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_CLOSED',
    });
  });

  it.each(refused)('says that an earlier statement failed: %s', async (_name, command) => {
    const transaction = await observed.driver.beginTransaction();
    const cause = await run(transaction, unknownStage()).catch((error: unknown) => error);

    await expect(run(transaction, command())).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause,
    });
    await transaction.rollback();
  });
});

describe('a lost connection', () => {
  let failing: ObservedDriver;

  beforeEach(async () => {
    failing = await observedDriver(replSet.getUri());
  });

  afterEach(async () => {
    try {
      expect(failing.unendedSessions()).toEqual([]);
    } finally {
      await failing.close();
      await observed.client.db('admin').command({ killAllSessions: [] });
    }
  });

  it('leaves the result of a commit unknown when both attempts lose it', async () => {
    const transaction = await failing.driver.beginTransaction();
    await run(transaction, insert(1));
    await loseConnectionOn(observed.client, 'commitTransaction', 2);

    await expect(transaction.commit()).rejects.toMatchObject({ name: 'MongoNetworkError' });
    expect(failing.sent).toEqual(['insert', 'commitTransaction', 'commitTransaction']);
  });

  it('commits once when only the first attempt loses it', async () => {
    const transaction = await failing.driver.beginTransaction();
    await run(transaction, insert(1));
    await loseConnectionOn(observed.client, 'commitTransaction', 1);

    await transaction.commit();

    expect(await items.countDocuments()).toBe(1);
  });

  it('ends the transaction when a statement loses it', async () => {
    const transaction = await failing.driver.beginTransaction();
    await run(transaction, insert(1));
    await loseConnectionOn(observed.client, 'insert', 1);

    const failure = await run(transaction, insert(2)).catch((error: unknown) => error);
    failing.sent.length = 0;

    expect(failure).toMatchObject({ name: 'MongoNetworkError' });
    const rolledBack = { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: failure };
    await expect(run(transaction, insert(3))).rejects.toMatchObject(rolledBack);
    await expect(transaction.commit()).rejects.toMatchObject(rolledBack);
    expect(failing.sent).toEqual([]);
    expect(await items.countDocuments()).toBe(0);
  });
});

describe('the client`s settings', () => {
  const observedWith = (query: string) => observedDriver(`${replSet.getUri()}&${query}`);

  it('reads from the primary when the URL prefers a secondary', async () => {
    await seed(2);
    const other = await observedWith('readPreference=secondaryPreferred');
    try {
      const transaction = await other.driver.beginTransaction();
      expect(await run(transaction, readAll())).toHaveLength(2);
      await run(transaction, insert(5));
      await transaction.commit();
      expect(await items.countDocuments()).toBe(3);
      expect(other.unendedSessions()).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('passes MongoDB`s error on when a write concern refuses transactions', async () => {
    const other = await observedWith('w=0');
    try {
      await expect(other.driver.beginTransaction()).rejects.toThrow(/unacknowledged write concern/);
      expect(other.unendedSessions()).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('passes the error of a commit on unchanged when the transaction may be stored', async () => {
    const other = await observedWith('w=2&wtimeoutMS=500');
    try {
      const transaction = await other.driver.beginTransaction();
      await run(transaction, insert(1));

      const failure = await transaction.commit().catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MongoServerError);
      expect((failure as MongoServerError).hasErrorLabel('TransientTransactionError')).toBe(false);
      expect(await items.countDocuments()).toBe(1);
      expect(other.unendedSessions()).toEqual([]);
    } finally {
      await other.close();
    }
  });
});

describe('a client from another copy of the mongodb package', () => {
  let other: ObservedDriver;

  beforeEach(async () => {
    const copy = secondCopyOfMongodb();
    expect(copy.MongoError).not.toBe(MongoError);
    other = await observedDriver(replSet.getUri(), copy.MongoClient);
  });

  afterEach(async () => {
    try {
      expect(other.unendedSessions()).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('keeps the transaction open after a refused argument', async () => {
    const transaction = await other.driver.beginTransaction();
    await expect(
      run(transaction, new UpdateOneWireCommand('items', {}, { n: 1 })),
    ).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
    await run(transaction, insert(1));
    await transaction.commit();
    expect(await items.countDocuments()).toBe(1);
  });

  it('says that nothing was stored when MongoDB ended the transaction', async () => {
    await seed(1);
    const transaction = await other.driver.beginTransaction();
    await run(transaction, increment(0));
    const { id } = other.unendedSessions()[0] ?? {};
    await observed.client.db('admin').command({ killSessions: [{ id: id?.id }] });

    await expect(transaction.commit()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: { codeName: 'NoSuchTransaction' },
    });
  });
});

describe('a driver connected to a URL', () => {
  it('commits a transaction', async () => {
    const driver = mongoRuntimeDriver.create();
    await expect(driver.beginTransaction()).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
    await driver.connect({ kind: 'url', url: replSet.getUri(), dbName });
    try {
      const transaction = await driver.beginTransaction();
      await collect(transaction.execute(insert(1)));
      await transaction.commit();
    } finally {
      await driver.close();
    }

    expect(await items.countDocuments()).toBe(1);
    await expect(driver.beginTransaction()).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
  });
});
