import {
  defineContract,
  enumType,
  field,
  member,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { all } from '@internal/mongo-orm';
import { MongoExistsExpr, MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { MongoParamRef } from '@internal/mongo-value';
import { timeouts } from '@repo/test-utils';
import { Int32, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const DB = 'document_reads';
const id = new ObjectId('65f0000000000000000000a1');
const other = new ObjectId('65f0000000000000000000a2');

const Role = enumType(
  'Role',
  { codecId: 'mongo/string@1' },
  member('User', 'user'),
  member('Admin', 'admin'),
);
const Address = valueObject('Address', {
  fields: { city: field.scalar(type.String()), tags: field.scalar(type.String()).many() },
});

const userFields = {
  _id: field.scalar(type.ObjectId()),
  name: field.scalar(type.String()),
  tags: field.scalar(type.String()).many(),
  notes: field.scalar(type.String()).many().optional(),
  role: field.namedType(Role).optional(),
  home: field.valueObject(Address).optional(),
  hits: field.scalar(type.Int()).optional(),
};
const User = model('User', { collection: 'users', fields: userFields });

const contract = defineContract({
  enums: { Role },
  valueObjects: { Address },
  models: {
    User,
    Guest: model('Guest', {
      collection: 'guests',
      controlPolicy: 'tolerated',
      fields: userFields,
    }),
    Post: model('Post', {
      collection: 'posts',
      fields: {
        _id: field.scalar(type.ObjectId()),
        title: field.scalar(type.String()),
        authorId: field.scalar(type.ObjectId()),
      },
      relations: { author: rel.belongsTo(User, { from: 'authorId', to: User.ref('_id') }) },
    }),
    Shop: model('Shop', {
      collection: 'shops',
      fields: { _id: field.scalar(type.String()), opensAt: field.scalar(type.Time()) },
    }),
  },
});

const sharedContract = defineContract({}, ({ field, model, type }) => ({
  models: {
    Person: model('Person', {
      collection: 'people',
      fields: { _id: field.scalar(type.ObjectId()), name: field.scalar(type.String()) },
    }),
    Customer: model('Customer', {
      collection: 'people',
      fields: { _id: field.scalar(type.ObjectId()), company: field.scalar(type.String()) },
    }),
  },
  roots: { people: 'Person', customers: 'Customer' },
}));

const fits = { _id: id, name: 'Ada', tags: ['a'] };
const row = {
  _id: id.toHexString(),
  name: 'Ada',
  tags: ['a'],
  notes: null,
  role: null,
  home: null,
  hits: null,
};

let replSet: MongoMemoryReplSet;
let client: MongoClient;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    instanceOpts: [
      { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
    ],
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = await new MongoClient(replSet.getUri()).connect();
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  await client.db(DB).dropDatabase();
});

const database = () => mongo({ contract, mongoClient: client, dbName: DB });
const sharedDatabase = () => mongo({ contract: sharedContract, mongoClient: client, dbName: DB });
const stored = (collection: string) => client.db(DB).collection(collection);

function failure(collection: string, details: Readonly<Record<string, unknown>>) {
  return {
    code: 'RUNTIME.DECODE_FAILED',
    details: { collection, documentId: id.toHexString(), ...details },
  };
}

describe('a document that lacks a required list', () => {
  it.each(['users', 'guests'] as const)(
    'fails on the %s of a Prisma 8 contract, naming the document and the field',
    async (collection) => {
      await stored(collection).insertOne({ _id: id, name: 'Ada' });
      await expect(database().orm[collection].all().toArray()).rejects.toMatchObject(
        failure(collection, { problem: 'missing-value', path: 'tags' }),
      );
      await stored(collection).updateOne({ _id: id }, { $set: { tags: null } });
      await expect(database().orm[collection].first()).rejects.toMatchObject(
        failure(collection, { problem: 'null-value', path: 'tags' }),
      );
    },
  );

  it('reads null when the list is optional', async () => {
    await stored('users').insertOne(fits);
    expect(await database().orm.users.first()).toEqual(row);
  });

  it('fails inside an embedded document', async () => {
    await stored('users').insertOne({ ...fits, home: { city: 'Paris' } });
    await expect(database().orm.users.first()).rejects.toMatchObject(
      failure('users', { problem: 'missing-value', path: 'home.tags' }),
    );
  });
});

describe('a required field with no value fails', () => {
  const missing = failure('users', { problem: 'missing-value', path: 'name' });

  beforeEach(async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
  });

  it('in an include, which gives the path from the document that was read', async () => {
    await stored('posts').insertOne({ _id: other, title: 'Hi', authorId: id });
    await expect(database().orm.posts.include('author').first()).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      details: {
        problem: 'missing-value',
        collection: 'posts',
        path: 'author.name',
        documentId: other.toHexString(),
      },
    });
  });

  it('in a prepared read', async () => {
    const db = database();
    const statement = await db.prepare({ id: 'mongo/objectId@1' }, (p) =>
      db.orm.users.where({ _id: p.id }).prepared.first(),
    );
    await expect(
      statement.query(await db.runtime(), { id: id.toHexString() }),
    ).rejects.toMatchObject(missing);
  });

  it('in a pipeline that keeps the field', async () => {
    const db = database();
    const runtime = await db.runtime();
    const users = db.query.from('users');
    for (const plan of [
      users.match(MongoFieldFilter.eq('_id', new MongoParamRef(id))).build(),
      users.project('name').build(),
      users.addFields((f) => ({ copy: f.name })).build(),
    ]) {
      await expect(runtime.query(plan).toArray()).rejects.toMatchObject(missing);
    }
  });

  it('in the document a write returns, saying that the write was applied', async () => {
    const db = database();
    const applied = {
      ...missing,
      message: expect.stringContaining('The write was applied'),
      details: { ...missing.details, write: 'applied' },
    };
    const user = db.orm.users.where({ _id: id.toHexString() });
    const hits = async () => (await stored('users').findOne({ _id: id }))?.['hits'];

    await expect(user.updateFirst({ hits: 1 })).rejects.toMatchObject(applied);
    expect(await hits()).toBe(1);
    await expect(user.updateAll({ hits: 2 }).toArray()).rejects.toMatchObject(applied);
    expect(await hits()).toBe(2);
    await expect(
      user.upsert({ create: { name: 'Eve', tags: [] }, update: { hits: 3 } }),
    ).rejects.toMatchObject(applied);
    expect(await hits()).toBe(3);
    const runtime = await db.runtime();
    await expect(
      runtime
        .query(
          db.query
            .from('users')
            .match(MongoFieldFilter.eq('_id', new MongoParamRef(id)))
            .findOneAndUpdate((f) => [f.hits.set(4)]),
        )
        .toArray(),
    ).rejects.toMatchObject(applied);
    expect(await hits()).toBe(4);
    await expect(user.deleteFirst()).rejects.toMatchObject(applied);
    expect(await stored('users').countDocuments()).toBe(0);
  });

  it('before deleteAll deletes anything', async () => {
    const error: unknown = await database()
      .orm.users.where(all())
      .deleteAll()
      .toArray()
      .then(undefined, (reason: unknown) => reason);
    expect(error).toMatchObject(missing);
    expect(error).toMatchObject({ message: expect.stringContaining('deleteAndCount') });
    expect(error).not.toHaveProperty('details.write');
    expect(await stored('users').countDocuments()).toBe(1);
    expect(await database().orm.users.where(all()).deleteAndCount()).toBe(1);
  });

  it('but not in a read that leaves the field out, nor in a write that returns no document', async () => {
    const user = database().orm.users.where({ _id: id.toHexString() });
    expect(await user.select('tags').updateFirst({ hits: 1 })).toEqual({ tags: [] });
    expect(await user.updateAndCount({ name: 'Ada' })).toBe(1);
    expect(await user.first()).toMatchObject({ name: 'Ada' });
  });
});

describe('a read that selects fields', () => {
  it('names the document, and returns rows that hold only those fields', async () => {
    await stored('users').insertMany([fits, { _id: other, name: new Int32(5), tags: [] }]);
    const names = database().orm.users.orderBy({ _id: 1 }).select('name');

    expect(await names.limit(1).all()).toEqual([{ name: 'Ada' }]);
    await expect(names.all().toArray()).rejects.toMatchObject({
      details: { problem: 'value-refused', path: 'name', documentId: other.toHexString() },
    });
  });

  it('does not decode an id it was not asked for', async () => {
    await stored('users').insertOne({ ...fits, _id: 'not an ObjectId' as never });
    const db = database();
    expect(await db.orm.users.select('name').all()).toEqual([{ name: 'Ada' }]);
    await expect(db.orm.users.select('_id').all().toArray()).rejects.toMatchObject({
      details: { problem: 'value-refused', path: '_id', documentId: '"not an ObjectId"' },
    });
  });
});

describe('an enum', () => {
  it('refuses a value that is not a member', async () => {
    await stored('users').insertOne({ ...fits, role: 'owner' });
    await expect(database().orm.users.first()).rejects.toMatchObject(
      failure('users', {
        problem: 'not-an-enum-member',
        path: 'role',
        members: ['user', 'admin'],
      }),
    );
  });
});

describe('a time stored in another form than a write stores', () => {
  it('fails, and reads once the query of the upgrade instructions has rewritten it', async () => {
    const times = {
      a: '09:30',
      b: '09:30:00',
      c: '09:30:00.5',
      d: '09:30:00.500000',
      e: '09:30:00.250',
    };
    await stored('shops').insertMany(
      Object.entries(times).map(([_id, opensAt]) => ({ _id: _id as never, opensAt })),
    );
    const shops = database().orm.shops;
    for (const _id of ['a', 'b', 'c', 'd']) {
      await expect(shops.where({ _id }).first()).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        details: { problem: 'value-refused', path: 'opensAt' },
      });
    }
    expect(await shops.where({ opensAt: '09:30' }).all()).toEqual([]);

    const { modifiedCount } = await stored('shops').updateMany(
      { opensAt: /^\d{2}:\d{2}(:\d{2}(\.(\d{1,2}|\d{3}0+))?)?$/ },
      [
        {
          $set: {
            opensAt: {
              $substrCP: [
                {
                  $concat: [
                    '$opensAt',
                    {
                      $cond: [
                        { $eq: [{ $strLenCP: '$opensAt' }, 5] },
                        ':00.000',
                        { $cond: [{ $eq: [{ $strLenCP: '$opensAt' }, 8] }, '.000', '00'] },
                      ],
                    },
                  ],
                },
                0,
                12,
              ],
            },
          },
        },
      ],
    );
    expect(modifiedCount).toBe(4);
    expect(await shops.orderBy({ _id: 1 }).all()).toEqual([
      { _id: 'a', opensAt: '09:30:00.000' },
      { _id: 'b', opensAt: '09:30:00.000' },
      { _id: 'c', opensAt: '09:30:00.500' },
      { _id: 'd', opensAt: '09:30:00.500' },
      { _id: 'e', opensAt: '09:30:00.250' },
    ]);
    expect(await shops.where({ opensAt: '09:30' }).all()).toHaveLength(2);
  });
});

describe('a collection that stores two models', () => {
  beforeEach(async () => {
    await stored('people').insertMany([
      { _id: id, name: 'Ada' },
      { _id: other, company: 'Prisma' },
    ]);
  });

  it('fails when a model meets a document of the other, and says what to do', async () => {
    await expect(sharedDatabase().orm.customers.all().toArray()).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringMatching(
        /Collection 'people' also stores Person, .*filter that only its own documents match.*discriminator.*separate collections/,
      ),
      details: { problem: 'missing-value', collection: 'people', path: 'company' },
    });
  });

  it('reads a document of the other model that has every required field', async () => {
    await stored('people').updateOne({ _id: id }, { $set: { company: 'Ada Ltd' } });
    expect(await sharedDatabase().orm.customers.select('company').all()).toHaveLength(2);
  });

  it('reads each model through a filter that only its documents match', async () => {
    const { people, customers } = sharedDatabase().orm;
    expect({
      people: await people.where(MongoExistsExpr.exists('name')).all(),
      customers: await customers.where(MongoExistsExpr.exists('company')).all(),
    }).toEqual({
      people: [{ _id: id.toHexString(), name: 'Ada' }],
      customers: [{ _id: other.toHexString(), company: 'Prisma' }],
    });
  });
});

describe('a dotted key a pipeline writes', () => {
  it('does not refuse a document that is correct', async () => {
    await stored('users').insertOne({ ...fits, home: { city: 'Paris', tags: [] } });
    const db = database();
    const runtime = await db.runtime();
    const plan = db.query
      .from('users')
      .addFields((f) => ({ 'home.label': f.name }))
      .build();
    expect(await runtime.query(plan).toArray()).toMatchObject([
      { name: 'Ada', home: { city: 'Paris', tags: [], label: 'Ada' } },
    ]);
  });
});
