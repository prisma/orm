import type { CrossReference } from '@internal/contract/types';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, model, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import mongoStatic, { contractFromJson } from '@internal/mongo/static';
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
type AnyContract = MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>;

type ContractWithRoots<Roots extends Record<string, string>> = Omit<typeof contract, 'roots'> & {
  readonly roots: {
    readonly [Root in keyof Roots]: CrossReference & { readonly model: Roots[Root] };
  };
};

/** The `contract.json` that 8.0 emitted for a TypeScript contract with these `roots`. No source can produce one any more. */
function emittedWithRoots<const Roots extends Record<string, string>>(
  source: MongoContract,
  roots: Roots,
) {
  const json = new MongoContractSerializer().serializeContract(source);
  return contractFromJson<ContractWithRoots<Roots>>({
    ...JSON.parse(JSON.stringify(json)),
    roots: Object.fromEntries(
      Object.entries(roots).map(([root, model]) => [root, { namespace: 'unbound', model }]),
    ),
  });
}

const dbName = 'client_names';

describe('the names on the MongoDB client', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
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

  describe('two models in one collection', () => {
    it('are both in db.orm, and each writes and reads its own fields', async () => {
      const { orm } = connected();

      const cat = await orm.Cat.create({ purr: 'soft' });
      const dog = await orm.Dog.create({ bark: 'loud' });

      expect(Object.keys(orm).sort()).toEqual(['Cat', 'Dog', 'Owner']);
      expect(await documents('animals')).toEqual([{ purr: 'soft' }, { bark: 'loud' }]);
      expect(await orm.Cat.where({ purr: 'soft' }).all()).toEqual([{ id: cat.id, purr: 'soft' }]);
      expect(await orm.Dog.where({ bark: 'loud' }).all()).toEqual([{ id: dog.id, bark: 'loud' }]);
    });

    it('are refused by db.mql.from(), and reached by db.raw and a $lookup stage', async () => {
      const db = connected();
      await client.db(dbName).collection('animals').insertOne({ purr: 'soft' });
      await client.db(dbName).collection('owners').insertOne({ name: 'soft', visits: 1 });

      // @ts-expect-error -- 'animals' stores Cat and Dog
      expect(() => db.mql.from('animals')).toThrow(
        expect.objectContaining({
          code: 'ORM.OPERATION_UNSUPPORTED',
          meta: { collection: 'animals', models: ['Cat', 'Dog'] },
        }),
      );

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
  });

  describe('a contract.json with the roots an author named', () => {
    const named = emittedWithRoots(contract, { owners: 'Cat', people: 'Owner' });

    it('keeps them in db.orm, while db.mql and db.raw go by collection name', async () => {
      const db = mongo({ contract: named, mongoClient: client, dbName });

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
    });

    it('is refused by mongo() where a root names a variant, and not by mongoStatic(), which has no orm', () => {
      const Task = model('Task', {
        collection: 'tasks',
        fields: { id: id(), kind: text() },
        discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
      });
      const Bug = model('Bug', { collection: 'tasks', base: Task, fields: { severity: text() } });
      const tasks = emittedWithRoots(defineContract({ models: { Task, Bug } }), {
        tasks: 'Task',
        bugs: 'Bug',
      });
      const refusal = expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(`"bugs" names "Bug", use db.orm.Task.variant('bug')`),
        meta: { roots: ['bugs'] },
      });

      expect(() => mongo({ contract: tasks, mongoClient: client, dbName })).toThrow(refusal);
      expect(mongoStatic({ contract: tasks }).mql.from('tasks').build().collection).toBe('tasks');
    });

    it('still reaches a model without a collection in the collection of its name', async () => {
      const Comment = model('Comment', { fields: { id: id(), text: text() } });
      const comments = emittedWithRoots(defineContract({ models: { Comment } }), {
        comments: 'Comment',
      });
      const db = mongo<AnyContract>({ contract: comments as never, mongoClient: client, dbName });

      await Reflect.get(db.orm, 'comments').create({ text: 'hello' });

      expect(await documents('Comment')).toEqual([{ text: 'hello' }]);
      expect(() => db.mql.from('comments')).toThrow(
        expect.objectContaining({ code: 'ORM.COLLECTION_UNKNOWN' }),
      );
    });
  });

  describe('the first statement of a client that has not connected', () => {
    it('can be db.query(plan)', async () => {
      await client.db(dbName).collection('owners').insertOne({ name: 'Ada', visits: 1 });
      await using db = unconnected();

      const rows = await db.query(db.mql.from('owners').project('name', 'visits').build());

      expect(rows).toMatchObject([{ name: 'Ada', visits: 1 }]);
    });

    it('can be db.execute(plan)', async () => {
      await client.db(dbName).collection('owners').insertOne({ name: 'Ada', visits: 1 });
      await using db = unconnected();

      const stats = await db.execute(
        db.mql
          .from('owners')
          .match((f) => f.name.eq('Ada'))
          .deleteMany(),
      );

      expect(stats).toEqual({ affectedRows: 1 });
      expect(await documents('owners')).toEqual([]);
    });
  });

  describe('the count of an update', () => {
    beforeEach(async () => {
      await client
        .db(dbName)
        .collection('owners')
        .insertMany([
          { name: 'Ada', visits: 1 },
          { name: 'Ada', visits: 2 },
          { name: 'Bob', visits: 1 },
        ]);
    });

    it('is the documents that matched, for each way to run one', async () => {
      const db = connected();
      const typed = db.mql
        .from('owners')
        .match((f) => f.name.eq('Ada'))
        .updateMany((f) => [f.visits.set(1)]);
      const raw = db.raw
        .collection('owners')
        .updateMany({ name: 'Ada' }, { $set: { visits: 1 } })
        .build();
      const prepared = await db.prepare({ name: 'mongo/string@1' }, (p) =>
        db.mql
          .from('owners')
          .match((f) => f.name.eq(p.name))
          .updateMany((f) => [f.visits.set(1)]),
      );
      const preparedRaw = await db.prepare({}, () => raw);
      const runtime = await db.runtime();

      expect({
        partlyChanged: await db.orm.Owner.where({ name: 'Ada' }).updateAndCount({ visits: 1 }),
        unchanged: await db.orm.Owner.where({ name: 'Ada' }).updateAndCount({ visits: 1 }),
        unmatched: await db.orm.Owner.where({ name: 'Eve' }).updateAndCount({ visits: 1 }),
        typed: await db.execute(typed),
        raw: await db.execute(raw),
        prepared: await prepared.execute(runtime, { name: 'Ada' }),
        preparedRaw: await preparedRaw.execute(runtime, {}),
      }).toEqual({
        partlyChanged: 2,
        unchanged: 2,
        unmatched: 0,
        typed: { affectedRows: 2 },
        raw: { affectedRows: 2 },
        prepared: { affectedRows: 2 },
        preparedRaw: { affectedRows: 2 },
      });
      expect(await db.query(typed)).toMatchObject([{ matchedCount: 2, modifiedCount: 0 }]);
    });

    it('counts the document an update with upsert: true inserts', async () => {
      const db = connected();
      const plan = db.mql
        .from('owners')
        .match((f) => f.name.eq('Eve'))
        .upsertOne((f) => [f.visits.set(1)]);
      expect({
        inserted: await db.execute(plan),
        matched: await db.execute(plan),
      }).toEqual({ inserted: { affectedRows: 1 }, matched: { affectedRows: 1 } });
    });
  });
});
