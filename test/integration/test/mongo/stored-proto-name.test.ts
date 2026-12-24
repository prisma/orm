import { defineContract, field, model, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, expect, it } from 'vitest';

const contract = defineContract({
  models: {
    Note: model('Note', {
      collection: 'notes',
      fields: {
        _id: field.scalar(type.ObjectId()),
        title: field.scalar(type.String()),
        proto: field.scalar(type.String()).mongo({ field: '__proto__' }),
      },
    }),
  },
});

let replSet: MongoMemoryReplSet;
let client: MongoClient;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    instanceOpts: [
      { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
    ],
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = await MongoClient.connect(replSet.getUri());
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

it(
  'a field stored as __proto__ is written by create, by both forms of an update and by upsert',
  async () => {
    const { notes } = mongo({ contract, mongoClient: client, dbName: 'stored_proto' }).orm;
    const note = notes.where({ title: 'a' });

    expect((await notes.create({ title: 'a', proto: 'create' })).proto).toBe('create');
    expect((await note.updateFirst({ proto: 'object' }))?.proto).toBe('object');
    expect((await note.updateFirst((n) => [n.proto.set('callback')]))?.proto).toBe('callback');
    expect((await note.first())?.proto).toBe('callback');
    const upserted = await notes
      .where({ title: 'b' })
      .upsert({ create: { title: 'b', proto: 'upsert' }, update: { title: 'b' } });
    expect(upserted.proto).toBe('upsert');
  },
  timeouts.spinUpMongoMemoryServer,
);
