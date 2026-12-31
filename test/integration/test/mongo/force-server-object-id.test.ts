import { defineContract, field, model, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { timeouts } from '@repo/test-utils';
import { type CommandStartedEvent, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const contract = defineContract({
  models: {
    Note: model('Note', {
      collection: 'notes',
      fields: { _id: field.scalar(type.ObjectId()), title: field.scalar(type.String()) },
    }),
  },
});
const dbName = 'force_server_object_id';

describe('a passed-in client that sets forceServerObjectId', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const sentIds: unknown[] = [];

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri(), {
      forceServerObjectId: true,
      monitorCommands: true,
    });
    client.on('commandStarted', (event: CommandStartedEvent) => {
      if (event.commandName !== 'insert') return;
      for (const document of event.command['documents']) sentIds.push(document._id);
    });
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await client.db(dbName).dropDatabase();
    sentIds.length = 0;
  });

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  async function storedIds(): Promise<Record<string, string>> {
    const documents = await client.db(dbName).collection('notes').find().toArray();
    return Object.fromEntries(documents.map(({ _id, title }) => [title, _id.toHexString()]));
  }

  it('create() and createAll() return the stored _id', async () => {
    const { Note: notes } = mongo({ contract, mongoClient: client, dbName }).orm;

    const created = [
      await notes.create({ title: 'one' }),
      ...(await notes.createAll([{ title: 'two' }, { title: 'three' }]).toArray()),
    ];

    expect(Object.fromEntries(created.map(({ _id, title }) => [title, _id]))).toEqual(
      await storedIds(),
    );
    expect(Object.keys(await storedIds())).toHaveLength(3);
  });

  it('a query builder insert returns the stored _id', async () => {
    const db = mongo({ contract, mongoClient: client, dbName });
    const plan = db.mql.from('notes').insertOne({ title: 'built' });

    const [result] = await (await db.runtime()).query(plan).toArray();

    expect(String(result?.insertedId)).toBe((await storedIds())['built']);
  });

  it("leaves the client's own inserts to the server", async () => {
    await mongo({ contract, mongoClient: client, dbName }).orm.notes.create({ title: 'prisma' });
    await client.db(dbName).collection('notes').insertOne({ title: 'own' });

    expect(sentIds).toEqual([expect.any(ObjectId), undefined]);
  });
});
