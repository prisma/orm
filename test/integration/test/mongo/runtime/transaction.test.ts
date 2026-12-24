import mongo from '@internal/mongo/runtime';
import { mongoOrm } from '@internal/mongo-orm';
import type { MongoRuntimeTransactionContext } from '@internal/mongo-runtime';
import { timeouts } from '@repo/test-utils';
import { MongoClient, MongoError } from 'mongodb';
import { type MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectObserved,
  contract,
  dbName,
  type Observed,
  secondCopyOfMongodb,
  startReplicaSet,
} from './transaction-fixtures';

let replSet: MongoMemoryReplSet;
let observer: MongoClient;
let observed: Observed;

const products = () => observer.db(dbName).collection('products');
const movements = () => observer.db(dbName).collection('movements');
const stock = async (sku: number) => (await products().findOne({ sku }))?.['stock'];
const seedProducts = (count: number) =>
  products().insertMany(Array.from({ length: count }, (_, i) => ({ sku: i + 10, stock: 0 })));

const rawProducts = () => observed.db.raw.collection('products');
const insertProduct = (sku: number) => rawProducts().insertOne({ sku, stock: 0 }).build();
const addStock = (sku: number) =>
  rawProducts()
    .updateOne({ sku }, { $inc: { stock: 1 } })
    .build();
const allProducts = () =>
  rawProducts()
    .aggregate<{ sku: number; stock: number }>([{ $sort: { sku: 1 } }])
    .build();
const insertMovement = (sku: number) =>
  observed.db.raw.collection('movements').insertOne({ sku }).build();

const prepareSetStock = () =>
  observed.db.prepare({ stock: 'mongo/int32@1' }, (p) =>
    observed.db.query
      .from('products')
      .match((f) => f.sku.eq(1))
      .updateMany((f) => [f.stock.set(p.stock)]),
  );

const nothingStored = {
  code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
  message: expect.stringMatching(/Nothing the transaction wrote was stored/),
};
const transactionClosed = { code: 'RUNTIME.TRANSACTION_CLOSED' };

beforeAll(async () => {
  replSet = await startReplicaSet();
  observer = await new MongoClient(replSet.getUri()).connect();
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await observer?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  await observer.db(dbName).dropDatabase();
  await products().createIndex({ sku: 1 }, { unique: true });
  await products().insertMany([
    { sku: 1, stock: 0 },
    { sku: 2, stock: 0 },
  ]);
  observed = await connectObserved(replSet.getUri());
});

afterEach(async () => {
  try {
    expect(observed.openSessions()).toEqual([]);
  } finally {
    await observed.close();
  }
});

describe('runtime.transaction', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('stores the writes of two collections and returns the callback`s result', async () => {
    const inside = await observed.runtime.transaction(async (tx) => {
      await tx.execute(addStock(1));
      await tx.query(insertMovement(1));
      const rows = await tx.query(allProducts());
      expect(await stock(1)).toBe(0);
      return rows.map((row) => row.stock);
    });

    expect(inside).toEqual([1, 0]);
    expect(await stock(1)).toBe(1);
    expect(await movements().countDocuments()).toBe(1);
  });

  it('stores nothing when the callback throws, and rejects with that error', async () => {
    const reason = new Error('no such product');

    const failure = await observed.runtime
      .transaction(async (tx) => {
        await tx.execute(addStock(1));
        await tx.query(insertMovement(1));
        throw reason;
      })
      .catch((error: unknown) => error);

    expect(failure).toBe(reason);
    expect(await stock(1)).toBe(0);
    expect(await movements().countDocuments()).toBe(0);
  });

  it('includes a query-builder pipeline and prepared handles', async () => {
    const { db, runtime } = observed;
    const bySku = await db.prepare({ sku: 'mongo/int32@1' }, (p) =>
      db.query
        .from('products')
        .match((f) => f.sku.eq(p.sku))
        .build(),
    );
    const setStock = await prepareSetStock();

    await runtime.transaction(async (tx) => {
      expect(await setStock.execute(tx, { stock: 5 })).toEqual({ affectedRows: 1 });
      const built = await tx.query(
        db.query
          .from('products')
          .match((f) => f.sku.eq(1))
          .build(),
      );
      expect(built.map((row) => row.stock)).toEqual([5]);
      expect((await bySku.query(tx, { sku: 1 })).map((row) => row.stock)).toEqual([5]);
      expect(await stock(1)).toBe(0);
    });

    expect(await stock(1)).toBe(5);
  });

  it('says whether the transaction has ended', async () => {
    const { kept } = await observed.runtime.transaction(async (tx) => {
      expect(tx.invalidated).toBe(false);
      return { kept: tx };
    });
    expect(kept.invalidated).toBe(true);
  });

  it('runs a transaction opened in the callback independently', async () => {
    const { runtime } = observed;
    await expect(
      runtime.transaction(async (tx) => {
        await tx.execute(addStock(1));
        await runtime.transaction((inner) => inner.execute(addStock(2)));
        throw new Error('outer');
      }),
    ).rejects.toThrow('outer');

    expect([await stock(1), await stock(2)]).toEqual([0, 1]);
  });
});

describe('a caught failure', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it.each([
    ['a duplicate key', () => insertProduct(1), 11000],
    [
      'an unknown stage',
      () =>
        rawProducts()
          .aggregate([{ $nope: 1 }])
          .build(),
      40324,
    ],
  ])('stores nothing after %s', async (_name, failing, code) => {
    const outcome = await observed.runtime
      .transaction(async (tx) => {
        await tx.execute(addStock(1));
        const failure = await tx
          .query<unknown>(failing())
          .toArray()
          .catch((error: unknown) => error);
        expect(failure).toMatchObject({ code });
        await products().updateOne({ sku: 1 }, { $inc: { stock: 10 } });
        await expect(tx.execute(addStock(2))).rejects.toMatchObject({
          code: 'DRIVER.TRANSACTION_ROLLED_BACK',
          cause: failure,
        });
      })
      .catch((error: unknown) => error);

    expect(outcome).toMatchObject({
      ...nothingStored,
      cause: { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: { code } },
    });
    expect([await stock(1), await stock(2)]).toEqual([10, 0]);
  });

  it('commits after a codec refused a value, and after a value that is not BSON', async () => {
    const setStock = await prepareSetStock();
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;

    await observed.runtime.transaction(async (tx) => {
      await expect(setStock.execute(tx, { stock: 1.5 })).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
      });
      await expect(tx.query(rawProducts().insertOne(circular).build()).toArray()).rejects.toThrow(
        /circular/,
      );
      await tx.execute(addStock(1));
    });

    expect(await stock(1)).toBe(1);
  });
});

describe('a result that cannot be read', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('leaves the transaction open when a returned document does not decode', async () => {
    const { db, runtime } = observed;
    const notJson = new Date(0);

    await runtime.transaction(async (tx) => {
      await tx.query(
        db.raw.collection('movements').insertOne({ sku: 1, details: notJson }).build(),
      );
      await expect(tx.query(db.query.from('movements').build()).toArray()).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
      });
      await tx.execute(addStock(1));
    });

    expect(await movements().countDocuments()).toBe(1);
    expect(await stock(1)).toBe(1);
  });

  it.each([
    ['updateFirst', true],
    ['updateFirst', false],
    ['updateAll', true],
    ['updateAll', false],
  ] as const)(
    'says of %s that its write waits for the commit, which decides: %s',
    async (method, commits) => {
      const { db, runtime } = observed;
      await products().insertOne({ sku: 3, stock: 'none' });
      const undo = new Error('undo');

      const outcome = runtime.transaction(async (tx) => {
        const changed = mongoOrm({ context: db.context, runtime: tx }).products.where({ sku: 3 });
        const write =
          method === 'updateAll'
            ? changed.updateAll({ sku: 4 }).toArray()
            : changed.updateFirst({ sku: 4 });
        await expect(write).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
          details: { path: 'stock', write: 'in-transaction' },
        });
        if (!commits) throw undo;
      });

      await (commits ? outcome : expect(outcome).rejects.toBe(undo));
      expect(await stock(4)).toBe(commits ? 'none' : undefined);
    },
  );

  it('leaves the transaction open when a middleware hook throws after the statement', async () => {
    const other = await connectObserved(replSet.getUri(), [
      {
        name: 'thrower',
        activityEnded: async (activity) => {
          if (activity.kind === 'statement') throw new Error('hook');
        },
      },
    ]);
    try {
      await other.runtime.transaction(async (tx) => {
        await expect(tx.execute(addStock(1))).rejects.toThrow('hook');
      });
      expect(await stock(1)).toBe(1);
    } finally {
      await other.close();
    }
  });
});

/** Starts a statement, and resolves when the client has sent it but the server has not answered. */
async function sentWithoutAnswer<T>(start: () => Promise<T>) {
  const before = observed.sent.length;
  const answer = start();
  answer.catch(() => undefined);
  for (let round = 0; observed.sent.length === before; round++) {
    if (round === 1000) throw new Error('the statement was not sent');
    await Promise.resolve();
  }
  return { answer };
}

describe('concurrent work', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('commits ten first statements sent at once', async () => {
    await observed.runtime.transaction((tx) =>
      Promise.all(Array.from({ length: 10 }, (_, i) => tx.query(insertMovement(i)).toArray())),
    );
    expect(await movements().countDocuments()).toBe(10);
  });

  it('does not commit when a statement that reached the driver and was not awaited fails', async () => {
    let failing: { readonly answer: Promise<unknown> } | undefined;
    const outcome = observed.runtime.transaction(async (tx) => {
      await tx.execute(addStock(1));
      failing = await sentWithoutAnswer(() => tx.query(insertProduct(1)).toArray());
    });

    await expect(outcome).rejects.toMatchObject({
      ...nothingStored,
      cause: { cause: { code: 11000 } },
    });
    await expect(failing?.answer).rejects.toMatchObject({ code: 11000 });
    expect(await stock(1)).toBe(0);
  });

  it('gives the result of a write that reached the driver and was not awaited', async () => {
    const { insert } = await observed.runtime.transaction(async (tx) => ({
      insert: await sentWithoutAnswer(() => tx.query(insertProduct(3)).toArray()),
    }));

    await expect(insert.answer).resolves.toMatchObject([{ insertedId: expect.anything() }]);
    expect(await stock(3)).toBe(0);
  });

  it('completes a write inside a loop over a stream of several batches', async () => {
    await seedProducts(250);
    await observed.runtime.transaction(async (tx) => {
      for await (const { sku } of tx.query(allProducts())) await tx.execute(addStock(sku));
    });
    expect(await products().countDocuments({ stock: 1 })).toBe(252);
  });

  it('refuses a stream, a statement and an unawaited statement after the end', async () => {
    await seedProducts(250);
    let unawaited: Promise<unknown> | undefined;
    const { kept, started, unread } = await observed.runtime.transaction(async (tx) => {
      const started = tx.query(allProducts())[Symbol.asyncIterator]();
      await started.next();
      unawaited = tx.execute(addStock(1));
      unawaited.catch(() => undefined);
      return { kept: tx, started, unread: tx.query(allProducts()) };
    });

    await expect(unawaited).rejects.toMatchObject(transactionClosed);
    await expect(started.next()).rejects.toMatchObject(transactionClosed);
    await expect(unread.toArray()).rejects.toMatchObject(transactionClosed);
    await expect(kept.execute(addStock(1))).rejects.toMatchObject(transactionClosed);
    expect(await stock(1)).toBe(0);
  });
});

/** The loop the documentation gives. */
function canRunAgain(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('hasErrorLabel' in error && typeof error.hasErrorLabel === 'function') {
    if (error.hasErrorLabel('UnknownTransactionCommitResult')) return false;
    if (error.hasErrorLabel('TransientTransactionError')) return true;
  }
  return canRunAgain(error.cause);
}

async function withRetries<T>(run: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === attempts || !canRunAgain(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** attempt));
    }
  }
}

/** Runs `body` in a transaction in the documented loop, and counts how often it ran. */
async function runInLoop(
  runtime: Observed['runtime'],
  body: (tx: MongoRuntimeTransactionContext, call: number) => Promise<void>,
) {
  let calls = 0;
  const failure = await withRetries(() =>
    runtime.transaction((tx) => {
      calls++;
      return body(tx, calls);
    }),
  ).catch((error: unknown) => error);
  return { calls, failure };
}

describe('running a transaction again', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('rejects the second of two transactions on one document with MongoDB`s error', async () => {
    const { runtime } = observed;
    await runtime.transaction(async (first) => {
      await first.execute(addStock(1));
      const failure = await runtime
        .transaction((second) => second.execute(addStock(1)))
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(MongoError);
      expect(failure).toMatchObject({ code: 112, codeName: 'WriteConflict' });
    });
    expect(await stock(1)).toBe(1);
  });

  it('completes both in the documented loop', async () => {
    const { runtime } = observed;
    let reportBothRead = () => {};
    const bothRead = new Promise<void>((resolve) => {
      reportBothRead = resolve;
    });
    let readers = 0;
    const move = () =>
      runInLoop(runtime, async (tx) => {
        await tx.query(allProducts());
        if (++readers === 2) reportBothRead();
        await bothRead;
        await tx.execute(addStock(1));
      });

    const [one, other] = await Promise.all([move(), move()]);

    expect([one.failure, other.failure]).toEqual([undefined, undefined]);
    expect(one.calls + other.calls).toBeGreaterThan(2);
    expect(await stock(1)).toBe(2);
  });

  it('works on a client from another copy of the mongodb package', async () => {
    const other = await connectObserved(replSet.getUri(), [], secondCopyOfMongodb().MongoClient);
    try {
      const { calls, failure } = await runInLoop(other.runtime, async (tx, call) => {
        await tx.query(allProducts());
        if (call === 1) await products().updateOne({ sku: 1 }, { $inc: { stock: 10 } });
        await tx.execute(addStock(1));
      });
      expect([calls, failure]).toEqual([2, undefined]);
      expect(await stock(1)).toBe(11);
    } finally {
      await other.close();
    }
  });

  it('does not run again after a caught duplicate key', async () => {
    const { calls, failure } = await runInLoop(observed.runtime, async (tx) => {
      await tx
        .query(insertProduct(1))
        .toArray()
        .catch(() => undefined);
    });
    expect(failure).toMatchObject(nothingStored);
    expect(calls).toBe(1);
  });

  it('does not run again when the commit`s result is unknown', async () => {
    const other = await connectObserved(`${replSet.getUri()}&w=2&wtimeoutMS=500`);
    try {
      const { calls, failure } = await runInLoop(other.runtime, async (tx) => {
        await tx.execute(addStock(1));
      });

      expect(failure).toMatchObject({
        code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
        message: expect.stringMatching(/may have been stored\. Read the data/),
        cause: expect.any(MongoError),
      });
      expect(calls).toBe(1);
      expect(other.openSessions()).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('does not run again after an error that also says the result is unknown', async () => {
    const both = new MongoError('commit failed');
    both.addErrorLabel('TransientTransactionError');
    both.addErrorLabel('UnknownTransactionCommitResult');
    let calls = 0;
    const run = () => {
      calls++;
      return Promise.reject(new Error('wrapped', { cause: both }));
    };
    await expect(withRetries(run)).rejects.toThrow('wrapped');
    expect(calls).toBe(1);
  });

  it('does not run again when the connection is lost during the commit', async () => {
    const admin = observer.db('admin');
    const { calls, failure } = await runInLoop(observed.runtime, async (tx) => {
      await tx.execute(addStock(1));
      await admin.command({
        configureFailPoint: 'failCommand',
        mode: { times: 2 },
        data: { failCommands: ['commitTransaction'], closeConnection: true },
      });
    });
    await admin.command({ killAllSessions: [] });

    expect(failure).toMatchObject({
      code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
      message: expect.stringMatching(/may have been stored\. Read the data/),
      cause: { name: 'MongoNetworkError' },
    });
    expect(calls).toBe(1);
  });

  it('runs again after the server ended the transaction at its time limit', async () => {
    const limit = (seconds: number) =>
      observer.db('admin').command({ setParameter: 1, transactionLifetimeLimitSeconds: seconds });
    await limit(1);
    const { calls, failure } = await runInLoop(observed.runtime, async (tx, call) => {
      await tx.execute(addStock(1));
      if (call === 1) await products().updateOne({ sku: 1 }, { $inc: { stock: 10 } });
    }).finally(() => limit(60));

    expect(failure).toBeUndefined();
    expect(calls).toBe(2);
    expect(await stock(1)).toBe(11);
  });
});

describe('closing', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('lets an open transaction finish, then resolves, and leaves the application`s client open', async () => {
    const { db, runtime, mongoClient } = observed;
    const events: string[] = [];
    let closing: Promise<unknown> | undefined;
    await runtime.transaction(async (tx) => {
      closing = db.close().then(() => events.push('closed'));
      await expect(runtime.query(allProducts()).toArray()).rejects.toMatchObject({
        code: 'DRIVER.NOT_CONNECTED',
      });
      await tx.execute(addStock(1));
      events.push('callback done');
    });
    await closing;

    expect(events).toEqual(['callback done', 'closed']);
    expect(await mongoClient.db(dbName).collection('products').findOne({ sku: 1 })).toMatchObject({
      stock: 1,
    });
    await expect(runtime.transaction(async () => 1)).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
    });
  });

  it('lets an open transaction finish on a client built from a URL', async () => {
    const db = mongo({ contract, url: replSet.getUri(), dbName });
    const runtime = await db.runtime();
    const startSession = vi.spyOn(MongoClient.prototype, 'startSession');
    const events: string[] = [];
    let closing: Promise<unknown> | undefined;
    try {
      await runtime.transaction(async (tx) => {
        closing = db.close().then(() => events.push('closed'));
        await tx.execute(addStock(1));
        events.push('callback done');
      });
      await closing;

      expect(events).toEqual(['callback done', 'closed']);
      expect(startSession).toHaveBeenCalled();
      expect(startSession.mock.results.map(({ value }) => value.hasEnded)).not.toContain(false);
    } finally {
      startSession.mockRestore();
    }
    expect(await stock(1)).toBe(1);
  });
});

describe('a standalone server', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('refuses a read and a write, also when the callback catches the error', async () => {
    const server = await MongoMemoryServer.create();
    const standalone = await connectObserved(server.getUri());
    const unsupported = { code: 'DRIVER.TRANSACTION_UNSUPPORTED' };
    try {
      for (const plan of [allProducts(), insertProduct(1)]) {
        await expect(
          standalone.runtime.transaction((tx) => tx.query<unknown>(plan).toArray()),
        ).rejects.toMatchObject(unsupported);
        await expect(
          standalone.runtime.transaction(async (tx) => {
            await tx
              .query<unknown>(plan)
              .toArray()
              .catch(() => undefined);
          }),
        ).rejects.toMatchObject({ ...nothingStored, cause: { cause: unsupported } });
      }
      const stored = standalone.mongoClient.db(dbName).collection('products');
      expect(await stored.countDocuments()).toBe(0);
      expect(standalone.openSessions()).toEqual([]);
    } finally {
      await standalone.close();
      await server.stop();
    }
  });
});
