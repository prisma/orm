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
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  dbName,
  type ObservedDriver,
  observedDriver,
  run,
  secondCopyOfMongodb,
} from './transaction-fixtures';

let server: MongoMemoryServer;
let observed: ObservedDriver;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  observed = await observedDriver(server.getUri());
});

afterAll(async () => {
  await observed?.close();
  await server?.stop();
});

describe('a transaction on a standalone server', () => {
  const update = { $set: { n: 1 } };

  it.each<[string, AnyMongoDmlWireCommand]>([
    ['aggregate', new AggregateWireCommand('items', [])],
    ['insertOne', new InsertOneWireCommand('items', { n: 1 })],
    ['insertMany', new InsertManyWireCommand('items', [{ n: 1 }, { n: 2 }])],
    ['updateOne', new UpdateOneWireCommand('items', {}, update, true)],
    ['updateMany', new UpdateManyWireCommand('items', {}, update, true)],
    ['deleteOne', new DeleteOneWireCommand('items', {})],
    ['deleteMany', new DeleteManyWireCommand('items', {})],
    ['findOneAndUpdate', new FindOneAndUpdateWireCommand('items', {}, update, true)],
    ['findOneAndDelete', new FindOneAndDeleteWireCommand('items', {})],
  ])('is refused with the reason when %s is the first statement', async (_name, command) => {
    const transaction = await observed.driver.beginTransaction();

    const refusal = await run(transaction, command).catch((error: unknown) => error);

    expect(refusal).toMatchObject({
      code: 'DRIVER.TRANSACTION_UNSUPPORTED',
      message: expect.stringContaining('replica set'),
      fix: expect.stringContaining('--replSet rs0'),
      cause: { name: expect.stringContaining('Mongo') },
    });
    await expect(transaction.commit()).rejects.toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      cause: refusal,
    });
    expect(await observed.client.db(dbName).collection('items').countDocuments()).toBe(0);
    expect(observed.unendedSessions()).toEqual([]);
  });

  it.each<[string, AnyMongoDmlWireCommand]>([
    ['read', new AggregateWireCommand('items', [])],
    ['write', new InsertOneWireCommand('items', { n: 1 })],
  ])('is recognised for a %s on a client from another copy of mongodb', async (_name, command) => {
    const other = await observedDriver(server.getUri(), secondCopyOfMongodb().MongoClient);
    try {
      const transaction = await other.driver.beginTransaction();
      await expect(run(transaction, command)).rejects.toMatchObject({
        code: 'DRIVER.TRANSACTION_UNSUPPORTED',
      });
      await transaction.rollback();
    } finally {
      await other.close();
    }
  });

  it('commits when no statement was sent', async () => {
    const transaction = await observed.driver.beginTransaction();
    await expect(transaction.commit()).resolves.toBeUndefined();
  });
});
