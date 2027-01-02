import { InsertOneWireCommand } from '@internal/mongo-wire';
import { structuredError } from '@internal/utils/structured-error';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  dbName,
  type ObservedDriver,
  observedDriver,
  run,
  startReplicaSet,
} from './transaction-fixtures';

let replSet: MongoMemoryReplSet;
let observed: ObservedDriver;

beforeAll(async () => {
  replSet = await startReplicaSet();
});

afterAll(async () => {
  await replSet?.stop();
});

beforeEach(async () => {
  observed = await observedDriver(replSet.getUri());
  await items().deleteMany({});
  observed.sent.length = 0;
});

afterEach(async () => {
  try {
    expect(observed.openSessions()).toEqual([]);
  } finally {
    await observed.close();
  }
});

const items = () => observed.client.db(dbName).collection<{ _id: number }>('items');
const insert = (_id: number) => new InsertOneWireCommand('items', { _id });

describe('answered()', () => {
  it('waits for the statements before it, and leaves the transaction open', async () => {
    const transaction = await observed.driver.beginTransaction();
    const answers: string[] = [];
    observed.client.on('commandSucceeded', ({ commandName }) => answers.push(commandName));
    const write = run(transaction, insert(1));

    await transaction.answered();
    expect(answers).toEqual(['insert']);
    await write;

    expect(observed.sent).toEqual(['insert']);
    await run(transaction, insert(2));
    await transaction.commit();
    expect(await items().countDocuments()).toBe(2);
  });

  it('sends nothing in a transaction without statements', async () => {
    const transaction = await observed.driver.beginTransaction();
    await transaction.answered();
    await transaction.rollback();
    expect(observed.sent).toEqual([]);
  });

  it('rejects when a statement before it failed', async () => {
    const transaction = await observed.driver.beginTransaction();
    const writes = Promise.allSettled([run(transaction, insert(1)), run(transaction, insert(1))]);

    await expect(transaction.answered()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: { code: 11000 },
    });
    await writes;
  });
});

describe('rollback() with the error of a callback', () => {
  it('stores nothing, and refuses later work with that error as the cause', async () => {
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, insert(1));
    const error = new Error('no stock');

    await transaction.rollback({ error });
    observed.sent.length = 0;

    const rolledBack = {
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      message: expect.stringMatching(
        /MongoDB cannot undo a part of a transaction.*error: no stock$/,
      ),
      fix: expect.stringContaining('after that transaction'),
      cause: error,
    };
    await expect(run(transaction, insert(2))).rejects.toMatchObject(rolledBack);
    await expect(transaction.answered()).rejects.toMatchObject(rolledBack);
    await expect(transaction.commit()).rejects.toMatchObject(rolledBack);
    expect(observed.sent).toEqual([]);
    expect(await items().countDocuments()).toBe(0);
  });

  it('keeps the error of the statement that failed first', async () => {
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, insert(1));
    const failure = await run(transaction, insert(1)).catch((error: unknown) => error);

    await transaction.rollback({ error: new Error('later') });

    await expect(transaction.commit()).rejects.toMatchObject({ cause: failure });
  });

  it('keeps the first of two reasons', async () => {
    const transaction = await observed.driver.beginTransaction();
    const first = new Error('first');
    await transaction.rollback({ error: first });
    await transaction.rollback({ error: new Error('second') });
    await expect(transaction.commit()).rejects.toMatchObject({ cause: first });
  });

  it('changes nothing after a commit', async () => {
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, insert(1));
    await transaction.commit();
    await transaction.rollback({ error: new Error('late') });
    await expect(run(transaction, insert(2))).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_CLOSED',
    });
    expect(await items().countDocuments()).toBe(1);
  });

  it('names both mistakes that leave an inner transaction open, and gives the advice for them', async () => {
    const transaction = await observed.driver.beginTransaction();
    const error = structuredError('RUNTIME.TRANSACTION_SUSPENDED', 'Still open.', {
      fix: 'Await it.',
    });
    await transaction.rollback({ error });
    await expect(transaction.commit()).rejects.toMatchObject({
      message: expect.stringContaining(
        'because the transaction was used, or its callback returned, while an inner transaction was still open.',
      ),
      fix: 'Await it.',
      cause: error,
    });
  });
});
