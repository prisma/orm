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
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import type { MongoMiddleware } from '@internal/mongo-runtime';
import { MongoParamRef } from '@internal/mongo-value';
import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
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
  role: field.namedType(Role).optional(),
  home: field.valueObject(Address).optional(),
  hits: field.scalar(type.Int()).optional(),
};
const User = model('User', { collection: 'users', fields: userFields });
const Post = model('Post', {
  collection: 'posts',
  fields: {
    _id: field.scalar(type.ObjectId()),
    title: field.scalar(type.String()),
    authorId: field.scalar(type.ObjectId()),
  },
  relations: { author: rel.belongsTo(User, { from: 'authorId', to: User.ref('_id') }) },
});
const Guest = model('Guest', {
  collection: 'guests',
  controlPolicy: 'tolerated',
  fields: userFields,
});
const Team = model('Team', {
  collection: 'teams',
  fields: { _id: field.scalar(type.ObjectId()) },
  relations: { posts: rel.hasMany(Post, { from: '_id', to: 'authorId' }) },
});
const Place = valueObject('Place', {
  fields: {
    city: field.scalar(type.String()),
    ownerId: field.scalar(type.ObjectId()),
    since: field.scalar(type.DateTime()),
  },
});
const Places = model('Places', {
  collection: 'places',
  fields: {
    _id: field.scalar(type.ObjectId()),
    name: field.scalar(type.String()),
    main: field.valueObject(Place),
    second: field.valueObject(Place).optional(),
    all: field.valueObject(Place).many(),
    maybe: field.valueObject(Place).many().optional(),
  },
});
const contract = defineContract({
  enums: { Role },
  valueObjects: { Address, Place },
  models: { User, Post, Guest, Team, Places },
});

const fits = { _id: id, name: 'Ada', tags: ['a'] };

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
const stored = (collection: string) => client.db(DB).collection(collection);

function failure(collection: string, path: string, documentId = id) {
  return {
    code: 'RUNTIME.DECODE_FAILED',
    details: { collection, path, documentId: documentId.toHexString() },
  };
}

const finding = {
  label: expect.stringContaining('filter the collection by the BSON type of the _id, with $type'),
  kind: 'user-choice',
  reason: expect.any(String),
};

describe('a stored document that does not fit its model', () => {
  it.each([
    ['a value of another type', { ...fits, name: 5 }, 'name'],
    ['a missing value', { _id: id, tags: [] }, 'name'],
    ['a missing list', { _id: id, name: 'Ada' }, 'tags'],
    ['a value that is no member of the enum', { ...fits, role: 'owner' }, 'role'],
    ['a missing list in an embedded document', { ...fits, home: { city: 'Paris' } }, 'home.tags'],
  ])('fails the read with %s, naming the document and the field', async (_what, document, path) => {
    await stored('users').insertOne(document);
    await expect(database().orm.users.all().toArray()).rejects.toMatchObject(
      failure('users', path),
    );
    expect(await database().orm.users.select('_id').all()).toEqual([{ _id: id.toHexString() }]);
  });

  it('fails for a missing list in a collection that Prisma does not manage', async () => {
    await stored('guests').insertOne({ _id: id, name: 'Ada' });
    await expect(database().orm.guests.first()).rejects.toMatchObject(failure('guests', 'tags'));
  });

  it('is named without its _id when select leaves the id out', async () => {
    await stored('users').insertOne({ ...fits, name: 5 });
    const error: unknown = await database()
      .orm.users.select('name')
      .first()
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ details: { collection: 'users', path: 'name' } });
    expect(error).not.toHaveProperty('details.documentId');
  });

  it('is named itself when an include joined it, to one or to many', async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
    await stored('posts').insertOne({ _id: other, title: 'Hi', authorId: id });
    await expect(database().orm.posts.include('author').first()).rejects.toMatchObject(
      failure('users', 'name'),
    );

    await stored('teams').insertOne({ _id: id });
    await stored('posts').updateOne({ _id: other }, { $set: { title: 5 } });
    await expect(database().orm.teams.include('posts').first()).rejects.toMatchObject(
      failure('posts', 'title', other),
    );
  });

  it('fails a prepared read and the pipelines that keep the field', async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
    const db = database();
    const runtime = await db.runtime();
    const statement = await db.prepare({ id: 'mongo/objectId@1' }, (p) =>
      db.orm.users.where({ _id: p.id }).prepared.first(),
    );
    await expect(statement.query(runtime, { id: id.toHexString() })).rejects.toMatchObject(
      failure('users', 'name'),
    );
    await expect(
      runtime.query(db.query.from('users').project('name').build()).toArray(),
    ).rejects.toMatchObject(failure('users', 'name'));
  });
});

describe('a write that returns a document that does not fit', () => {
  it('fails, saying that the write was stored', async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
    const db = database();
    const user = db.orm.users.where({ _id: id.toHexString() });
    const hits = async () => (await stored('users').findOne({ _id: id }))?.['hits'];
    const { code, details } = failure('users', 'name');
    const applied = {
      code,
      details: { ...details, write: 'applied' },
      message: expect.stringContaining('The write took effect, so do not repeat it.'),
    };

    await expect(user.updateFirst({ hits: 1 })).rejects.toMatchObject(applied);
    expect(await hits()).toBe(1);
    await expect(user.updateAll({ hits: 2 }).toArray()).rejects.toMatchObject(applied);
    expect(await hits()).toBe(2);
    await expect(
      user.upsert({ create: { name: 'Eve', tags: [] }, update: { hits: 3 } }),
    ).rejects.toMatchObject(applied);
    expect(await hits()).toBe(3);
    const increment = db.query
      .from('users')
      .match(MongoFieldFilter.eq('_id', new MongoParamRef(id)))
      .findOneAndUpdate((f) => [f.hits.inc(1)]);
    await expect((await db.runtime()).query(increment).toArray()).rejects.toMatchObject(applied);
    expect(await hits()).toBe(4);
    await expect(user.deleteFirst()).rejects.toMatchObject(applied);
    expect(await stored('users').countDocuments()).toBe(0);
  });

  it('says nothing about a write when a middleware answered the update of updateAll', async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
    const answersUpdates: MongoMiddleware = {
      name: 'answers updates',
      familyId: 'mongo',
      intercept: {
        onQuery: async ({ command }) =>
          command.kind === 'updateMany'
            ? { rows: [{ matchedCount: 1, modifiedCount: 1 }] }
            : undefined,
      },
    };
    const db = mongo({ contract, mongoClient: client, dbName: DB, middleware: [answersUpdates] });
    const error: unknown = await db.orm.users
      .where({ _id: id.toHexString() })
      .updateAll({ hits: 1 })
      .toArray()
      .catch((reason: unknown) => reason);
    expect(await stored('users').findOne()).toEqual({ _id: id, tags: [] });
    expect(error).toMatchObject(failure('users', 'name'));
    expect(error).not.toHaveProperty('details.write');
    expect(error).not.toMatchObject({ message: expect.stringContaining('The write took effect') });
  });

  it('says so also when updateAll includes the document that does not fit', async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
    await stored('posts').insertOne({ _id: other, title: 'Hi', authorId: other });
    const update = database()
      .orm.posts.include('author')
      .where({ _id: other.toHexString() })
      .updateAll({ authorId: id.toHexString() });
    const { details } = failure('users', 'name');
    await expect(update.toArray()).rejects.toMatchObject({
      details: { ...details, write: 'applied' },
    });
    expect(await stored('posts').findOne()).toMatchObject({ authorId: id });
  });

  it('is not named by an _id that cannot be decoded, and the advice says how to find it', async () => {
    const secret = 'ada@example.com';
    const wrongId = { ...fits, _id: secret as never };
    const refused = { nextActions: expect.arrayContaining([{ ...finding }]) };
    await stored('users').insertOne(wrongId);
    const other = { ...wrongId, name: 5 };
    for (const document of [wrongId, other]) {
      await stored('users').replaceOne({}, document);
      const error = await database()
        .orm.users.first()
        .then(
          () => expect.unreachable('the read fails'),
          (failed: { message: string; details: object }) => failed,
        );
      expect(error).toMatchObject({ details: { collection: 'users' }, ...refused });
      expect(error.details).not.toHaveProperty('documentId');
      expect(JSON.stringify([error, error.message])).not.toContain(secret);
    }
    expect(await stored('users').countDocuments({ _id: { $type: 'string' } as never })).toBe(1);
  });

  it('is not sent by deleteAll, which reads the documents first', async () => {
    await stored('users').insertOne({ _id: id, tags: [] });
    const error: unknown = await database()
      .orm.users.where(all())
      .deleteAll()
      .toArray()
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject(failure('users', 'name'));
    expect(error).not.toHaveProperty('details.write');
    expect(await stored('users').countDocuments()).toBe(1);
  });
});

describe('a pipeline that writes a dotted key', () => {
  const since = new Date(5);
  const place = { city: 'Paris', ownerId: other, since };
  const read = {
    city: 'Paris',
    ownerId: other.toHexString(),
    since,
    label: 'L',
  };
  const labelled = async (key: string) => {
    const db = database();
    const places = db.query.from('places').addFields((f) => ({ [key]: f.name }));
    return (await db.runtime()).query(places.build()).toArray();
  };

  it('decodes and checks what is stored beside the key', async () => {
    const stays = { _id: id, name: 'L', main: place, all: [place, place] };
    await stored('places').insertOne({ ...stays, second: place });
    expect(await labelled('main.label')).toMatchObject([{ main: read }]);
    expect(await labelled('second.label')).toMatchObject([{ second: read }]);
    expect(await labelled('all.label')).toMatchObject([{ all: [read, read] }]);
    await stored('places').updateOne({ _id: id }, { $set: { maybe: [place] } });
    expect(await labelled('maybe.label')).toMatchObject([{ maybe: [read] }]);

    const wrong = { ...place, city: 5 };
    for (const [key, path] of [
      ['main.label', 'main.city'],
      ['second.label', 'second.city'],
      ['all.label', 'all.1.city'],
      ['maybe.label', 'maybe.1.city'],
    ] as const) {
      await stored('places').updateOne({ _id: id }, { $set: { ...stays, second: place } });
      const [field = ''] = key.split('.');
      await stored('places').updateOne(
        { _id: id },
        { $set: { [field]: path.includes('.1.') ? [place, wrong] : wrong } },
      );
      await expect(labelled(key)).rejects.toMatchObject(failure('places', path));
    }
  });

  it('does not refuse what it created itself', async () => {
    await stored('places').insertOne({ _id: id, name: 'L', main: place, all: [] });
    expect(await labelled('second.label')).toMatchObject([{ second: { label: 'L' } }]);
    expect(await labelled('all.label')).toMatchObject([{ all: [] }]);
  });

  it('refuses the one document that MongoDB creates where a list is missing', async () => {
    await stored('places').insertOne({ _id: id, name: 'L', main: place, all: [] });
    await expect(labelled('maybe.label')).rejects.toMatchObject({
      ...failure('places', 'maybe'),
      message: expect.stringContaining('has a single value where a list belongs'),
      nextActions: expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('filter out the documents') }),
      ]),
    });
    await stored('places').insertMany([
      { _id: other, name: 'null', main: place, all: [], maybe: null },
      { _id: new ObjectId(), name: 'empty', main: place, all: [], maybe: [] },
    ]);
    const db = database();
    const filtered = db.query
      .from('places')
      .match(MongoFieldFilter.neq('maybe', null))
      .addFields((f) => ({ 'maybe.label': f.name }));
    expect(await (await db.runtime()).query(filtered.build()).toArray()).toMatchObject([
      { name: 'empty', maybe: [] },
    ]);
  });
});
