import type { MongoMiddleware } from '@internal/mongo-runtime';
import { timeouts } from '@repo/test-utils';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectObserved, dbName, type Observed, startReplicaSet } from './transaction-fixtures';

let replSet: MongoMemoryReplSet;
let observed: Observed;
let events: string[];
let refuseStart: Error | undefined;
let failEnd: Error | undefined;

const recorder: MongoMiddleware = {
  name: 'recorder',
  async activityStarted(activity, ctx) {
    events.push(`${activity.kind} started in ${ctx.scope}, inside=${ctx.inTransaction()}`);
    if (refuseStart !== undefined) throw refuseStart;
  },
  async activityEnded(activity, result) {
    events.push(`${activity.kind} ${result.outcome}`);
    if (failEnd !== undefined && activity.kind === 'transaction') throw failEnd;
  },
  async activityFinalized(activity, result) {
    events.push(`${activity.kind} finalized ${result.outcome}`);
  },
};

const insert = (_id: number) =>
  observed.db.raw.collection('movements').insertOne({ _id, sku: 1 }).build();

const statement = (outcome: string) => [
  'statement started in transaction, inside=true',
  `statement ${outcome}`,
];
const transactionStarted = 'transaction started in transaction, inside=false';

beforeAll(async () => {
  replSet = await startReplicaSet();
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  events = [];
  refuseStart = undefined;
  failEnd = undefined;
  observed = await connectObserved(replSet.getUri(), [recorder]);
  await observed.mongoClient.db(dbName).collection('movements').deleteMany({});
});

afterEach(async () => {
  try {
    expect(observed.unendedSessions()).toEqual([]);
  } finally {
    await observed.close();
  }
});

describe('middleware', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  it('sees a commit finalize the statements and the transaction', async () => {
    await observed.runtime.transaction(async (tx) => {
      await tx.query(insert(1));
      await tx.query(insert(2));
    });

    expect(events).toEqual([
      transactionStarted,
      ...statement('succeeded'),
      ...statement('succeeded'),
      'transaction succeeded',
      'statement finalized committed',
      'statement finalized committed',
      'transaction finalized committed',
    ]);
  });

  it('can reject the call from activityEnded after the commit, and the write stays stored', async () => {
    failEnd = new Error('hook');

    await expect(observed.runtime.transaction((tx) => tx.query(insert(1)).toArray())).rejects.toBe(
      failEnd,
    );

    expect(events).toEqual([
      transactionStarted,
      ...statement('succeeded'),
      'transaction succeeded',
      'statement finalized committed',
      'transaction finalized committed',
    ]);
    expect(await observed.mongoClient.db(dbName).collection('movements').countDocuments()).toBe(1);
  });

  it('sees a rollback', async () => {
    await expect(
      observed.runtime.transaction(async (tx) => {
        await tx.query(insert(1));
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');

    expect(events).toEqual([
      transactionStarted,
      ...statement('succeeded'),
      'transaction succeeded',
      'statement finalized rolled-back',
      'transaction finalized rolled-back',
    ]);
  });

  it('sees a caught failure reject the commit', async () => {
    await expect(
      observed.runtime.transaction(async (tx) => {
        await tx.query(insert(1));
        await tx
          .query(insert(1))
          .toArray()
          .catch(() => undefined);
      }),
    ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_COMMIT_FAILED' });

    expect(events).toEqual([
      transactionStarted,
      ...statement('succeeded'),
      ...statement('failed'),
      'transaction failed',
      'statement finalized rolled-back',
      'statement finalized rolled-back',
      'transaction finalized rolled-back',
    ]);
  });

  it('sees an unknown outcome when a commit succeeds after a caught failure that was not sent', async () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;

    await observed.runtime.transaction(async (tx) => {
      await tx.query(insert(1));
      const refused = observed.db.raw.collection('movements').insertOne(circular).build();
      await expect(tx.query(refused).toArray()).rejects.toThrow(/circular/);
    });

    expect(events).toEqual([
      transactionStarted,
      ...statement('succeeded'),
      ...statement('failed'),
      'transaction succeeded',
      'statement finalized unknown',
      'statement finalized unknown',
      'transaction finalized unknown',
    ]);
    const movements = observed.mongoClient.db(dbName).collection('movements');
    expect(await movements.countDocuments()).toBe(1);
  });

  it('sees a rejected commit', async () => {
    const other = await connectObserved(`${replSet.getUri()}&w=2&wtimeoutMS=500`, [recorder]);
    try {
      await expect(
        other.runtime.transaction((tx) => tx.query(insert(1)).toArray()),
      ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_COMMIT_FAILED' });
    } finally {
      await other.close();
    }

    expect(events).toEqual([
      transactionStarted,
      ...statement('succeeded'),
      'transaction failed',
      'statement finalized unknown',
      'transaction finalized unknown',
    ]);
  });

  it('refuses a transaction from activityStarted, before a session is opened', async () => {
    refuseStart = new Error('refused');

    await expect(observed.runtime.transaction(async () => 1)).rejects.toBe(refuseStart);

    expect(events).toEqual([
      transactionStarted,
      'transaction failed',
      'transaction finalized rolled-back',
    ]);
  });

  it('sees nothing of a statement on a context whose transaction has ended', async () => {
    const { kept } = await observed.runtime.transaction(async (tx) => ({ kept: tx }));
    events = [];

    await expect(kept.query(insert(1)).toArray()).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_CLOSED',
    });
    expect(events).toEqual([]);
  });
});
