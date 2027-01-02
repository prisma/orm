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
    expect(observed.unendedSessions()).toEqual([]);
  } finally {
    await observed.close();
  }
});

const items = () => observed.client.db(dbName).collection<{ _id: number }>('items');
const insert = (_id: number) => new InsertOneWireCommand('items', { _id });

describe('waitForStatements()', () => {
  it('waits for the statements before it, and leaves the transaction open', async () => {
    const transaction = await observed.driver.beginTransaction();
    const answers: string[] = [];
    observed.client.on('commandSucceeded', ({ commandName }) => answers.push(commandName));
    const write = run(transaction, insert(1));

    await transaction.waitForStatements();
    expect(answers).toEqual(['insert']);
    await write;

    expect(observed.sent).toEqual(['insert']);
    await run(transaction, insert(2));
    await transaction.commit();
    expect(await items().countDocuments()).toBe(2);
  });

  it('sends nothing in a transaction without statements', async () => {
    const transaction = await observed.driver.beginTransaction();
    await transaction.waitForStatements();
    await transaction.rollback();
    expect(observed.sent).toEqual([]);
  });

  it('rejects when a statement before it failed', async () => {
    const transaction = await observed.driver.beginTransaction();
    const writes = Promise.allSettled([run(transaction, insert(1)), run(transaction, insert(1))]);

    await expect(transaction.waitForStatements()).rejects.toMatchObject({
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
      message:
        'The callback of a transaction() call failed: no stock. The whole MongoDB transaction was rolled back, and nothing it wrote was stored. MongoDB cannot undo a part of a transaction, so catching the error of an inner transaction does not save the rest. Run work that may fail on its own after the outermost transaction.',
      fix: 'Run work that may fail on its own after the outermost transaction.',
      cause: error,
    };
    await expect(run(transaction, insert(2))).rejects.toMatchObject(rolledBack);
    await expect(transaction.waitForStatements()).rejects.toMatchObject(rolledBack);
    await expect(transaction.commit()).rejects.toMatchObject(rolledBack);
    expect(observed.sent).toEqual([]);
    expect(await items().countDocuments()).toBe(0);
  });

  it('aborts and ends the session also when the thrown value has no text', async () => {
    const transaction = await observed.driver.beginTransaction();
    await run(transaction, insert(1));
    const error = Object.create(null);

    await transaction.rollback({ error });

    expect(observed.sent).toEqual(['insert', 'abortTransaction']);
    expect(observed.unendedSessions()).toEqual([]);
    const failure = await transaction.commit().catch((rejection: unknown) => rejection);
    expect(failure).toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      message: expect.stringContaining('failed: a value that has no text.'),
    });
    expect(failure).toHaveProperty('cause', error);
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

  it('repeats what the runtime says about an inner transaction that was still open', async () => {
    const transaction = await observed.driver.beginTransaction();
    const error = structuredError('RUNTIME.TRANSACTION_SUSPENDED', 'Still open.', {
      fix: 'Await it.',
    });
    await transaction.rollback({ error });
    await expect(transaction.commit()).rejects.toMatchObject({
      message:
        'Still open. The whole MongoDB transaction was rolled back, and nothing it wrote was stored.',
      fix: 'Await it.',
      cause: error,
    });
  });
});
