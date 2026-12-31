import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, model, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import type {
  AnyMongoTypeMaps,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import { MongoLookupStage } from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });
const text = () => field.scalar(type.String());

const Cat = model('Cat', { collection: 'animals', fields: { id: id(), purr: text() } });
const Dog = model('Dog', { collection: 'animals', fields: { id: id(), bark: text() } });
const Owner = model('Owner', {
  collection: 'owners',
  fields: { id: id(), name: text(), visits: field.scalar(type.Int32()) },
});

const contract = defineContract({ models: { Cat, Dog, Owner } });
const withOwnRoots = defineContract({}, () => ({
  models: { Cat, Dog, Owner },
  roots: { owners: 'Cat', people: 'Owner' },
}));

type AnyContract = MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>;

/** Loads `source` as if release 8.0.1 had emitted it. `roots` are those that this release would have written. */
function emittedBy801(source: MongoContract, roots: Readonly<Record<string, string>>) {
  const json = new MongoContractSerializer().serializeContract(source);
  return contractFromJson<AnyContract>({
    ...JSON.parse(JSON.stringify(json)),
    roots: Object.fromEntries(
      Object.entries(roots).map(([root, model]) => [root, { namespace: 'unbound', model }]),
    ),
  });
}

const severalModels = expect.objectContaining({
  code: 'ORM.OPERATION_UNSUPPORTED',
  meta: { collection: 'animals', models: ['Cat', 'Dog'] },
});
const dbName = 'query_builder_names';

describe('the collection names that the query builder and db.raw take', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;

  const documents = (collection: string) =>
    client.db(dbName).collection(collection).find().project({ _id: 0 }).toArray();
  const connected = () => mongo({ contract, mongoClient: client, dbName });
  const unconnected = () => mongo({ contract, url: replSet.getUri(), dbName });

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await client.db(dbName).dropDatabase();
  });

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  it('two models in one collection are refused by db.mql.from(), and reached by db.raw and a $lookup stage', async () => {
    const db = connected();
    await client.db(dbName).collection('animals').insertOne({ purr: 'soft' });
    await client.db(dbName).collection('owners').insertOne({ name: 'soft', visits: 1 });

    expect(() => db.mql.from('animals')).toThrow(severalModels);

    const raw = db.raw
      .collection('animals')
      .aggregate([{ $match: { purr: 'soft' } }])
      .build();
    expect(await db.query(raw)).toMatchObject([{ purr: 'soft' }]);

    const joined = db.mql
      .from('owners')
      .pipe(
        new MongoLookupStage({
          from: 'animals',
          localField: 'name',
          foreignField: 'purr',
          as: 'pets',
        }),
      )
      .build();
    expect(await db.query(joined)).toMatchObject([{ name: 'soft', pets: [{ purr: 'soft' }] }]);
  });

  it('db.mql and db.raw go by collection name when the author of the contract set other names in roots', async () => {
    const db = mongo({ contract: withOwnRoots, mongoClient: client, dbName });

    await db.orm.owners.create({ purr: 'soft' });
    await db.orm.people.create({ name: 'Ada', visits: 1 });

    expect(Object.keys(db.orm).sort()).toEqual(['owners', 'people']);
    expect(await documents('animals')).toEqual([{ purr: 'soft' }]);
    expect(await documents('owners')).toEqual([{ name: 'Ada', visits: 1 }]);
    expect(await db.query(db.mql.from('owners').project('name').build())).toMatchObject([
      { name: 'Ada' },
    ]);
    expect(await db.query(db.raw.collection('owners').aggregate([]).build())).toMatchObject([
      { name: 'Ada', visits: 1 },
    ]);
    const selfJoin = db.mql
      .from('owners')
      .lookup((from) =>
        from('owners')
          .on((local, foreign) => ({ local: local.name, foreign: foreign.name }))
          .as('same'),
      )
      .build();
    expect(await db.query(selfJoin)).toMatchObject([{ name: 'Ada', same: [{ name: 'Ada' }] }]);
    expect(() => db.mql.from('animals')).toThrow(severalModels);
  });

  it('a contract.json of release 8.0.1 with a root whose model has no collection is served by db.orm, and refused by db.mql.from() and db.raw', async () => {
    const Comment = model('Comment', { fields: { id: id(), text: text() } });
    const comments = emittedBy801(defineContract({ models: { Comment } }), {
      comments: 'Comment',
    });
    const db = mongo({ contract: comments, mongoClient: client, dbName });

    await Reflect.get(db.orm, 'comments').create({ text: 'hello' });

    expect(await documents('Comment')).toEqual([{ text: 'hello' }]);
    const unknown = expect.objectContaining({ code: 'ORM.COLLECTION_UNKNOWN' });
    expect(() => db.mql.from('comments')).toThrow(unknown);
    expect(() => db.raw.collection('comments')).toThrow(unknown);
  });

  it('a collection with two models is refused with a contract.json of release 8.0.1, too', () => {
    const contract801 = emittedBy801(contract, { animals: 'Dog', owners: 'Owner' });
    const db = mongo({ contract: contract801, mongoClient: client, dbName });

    expect(() => db.mql.from('animals')).toThrow(severalModels);
    expect(db.mql.from('owners').build().collection).toBe('owners');
  });

  describe('the first statement of a client that has not connected', () => {
    it('can be db.query(plan)', async () => {
      await client.db(dbName).collection('owners').insertOne({ name: 'Ada', visits: 1 });
      await using db = unconnected();

      const rows = await db.query(db.mql.from('owners').project('name', 'visits').build());

      expect(rows).toMatchObject([{ name: 'Ada', visits: 1 }]);
    });

    it('can be db.execute(plan), which counts the documents that an update changed', async () => {
      await client
        .db(dbName)
        .collection('owners')
        .insertMany([
          { name: 'Ada', visits: 1 },
          { name: 'Ada', visits: 2 },
        ]);
      await using db = unconnected();

      const stats = await db.execute(
        db.mql
          .from('owners')
          .match((f) => f.name.eq('Ada'))
          .updateMany((f) => [f.visits.set(2)]),
      );

      expect(stats).toEqual({ affectedRows: 1 });
    });
  });
});
