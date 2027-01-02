import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { all } from '@internal/mongo-orm';
import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';

const DB = 'required_relations';
const postId = new ObjectId('65f0000000000000000000a1');
const authorId = new ObjectId('65f0000000000000000000b1');
const gone = new ObjectId('65f0000000000000000000b9');

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

const Profile = model('Profile', {
  collection: 'profiles',
  fields: { id: id(), userId: field.scalar(type.ObjectId()) },
});
const User = model('User', {
  collection: 'users',
  fields: { id: id(), name: field.scalar(type.String()) },
  relations: { profile: rel.hasOne(Profile, { from: 'id', to: 'userId' }) },
});
const Party = model('Party', {
  collection: 'parties',
  fields: { id: id(), kind: field.scalar(type.String()) },
  discriminator: {
    field: 'kind',
    variants: { Person: { value: 'person' }, Company: { value: 'company' } },
  },
});
const Person = model('Person', {
  collection: 'parties',
  base: Party,
  fields: { code: field.scalar(type.String()) },
});
const Company = model('Company', {
  collection: 'parties',
  base: Party,
  fields: { vat: field.scalar(type.String()) },
});
const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: id(),
    title: field.scalar(type.String()),
    authorId: field.scalar(type.ObjectId()).mongo({ field: 'author_id' }),
    editorId: field.scalar(type.ObjectId()).optional(),
  },
  relations: {
    author: rel.belongsTo(User, { from: 'authorId', to: 'id' }),
    formerAuthor: rel.belongsTo(User, { from: 'authorId', to: 'id', optional: true }),
    editor: rel.belongsTo(User, { from: 'editorId', to: 'id' }),
  },
});
const Sale = model('Sale', {
  collection: 'sales',
  fields: { id: id(), sellerCode: field.scalar(type.String()) },
  relations: { seller: rel.belongsTo(Person, { from: 'sellerCode', to: 'code' }) },
});
const Comment = model('Comment', {
  collection: 'comments',
  fields: { id: id(), authorId: field.scalar(type.String()) },
  relations: { author: rel.belongsTo(User, { from: 'authorId', to: 'id' }) },
});
const contract = defineContract({
  models: { User, Party, Person, Company, Post, Sale, Profile, Comment },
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
const posts = () => database().orm.posts;
const stored = (collection: string) => client.db(DB).collection(collection);
const post = { _id: postId, title: 'Hi', author_id: gone };

const failureOf = (read: PromiseLike<unknown>) =>
  Promise.resolve(read).then(
    () => expect.unreachable('the read fails'),
    (error: { message: string; details: object; nextActions: { label: string }[] }) => error,
  );

const related = {
  collection: 'posts',
  path: 'author_id',
  relation: 'author',
  keyFields: ['authorId'],
  relatedModel: 'User',
  referencedFields: ['id'],
};
const named = { ...related, documentId: postId.toHexString() };

describe('an include of a required relation whose document is gone', () => {
  it('fails, naming the document that refers to it, and not the value of the key', async () => {
    await stored('users').insertOne({ _id: authorId, name: 'Ada' });
    await stored('posts').insertMany([{ ...post, _id: new ObjectId(), author_id: authorId }, post]);

    const error = await failureOf(posts().include('author').all().toArray());

    expect(error).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message:
        "Failed to include relation author of the document with _id 65f0000000000000000000a1 in collection 'posts': the relation is required, and there is no User whose id equals the document's authorId. If other models share collection 'posts', this may be a document of one of them, which needs no User.",
    });
    expect(error.details).toEqual(named);
    expect(error.nextActions.map(({ label }) => label)).toEqual([
      'If the User may be gone, declare relation author optional: with ? in a Prisma schema, or with optional: true in TypeScript. It then reads as null',
      'Repair the data: restore the User, set authorId to the id of the right User, or delete the document',
      'Leave the include out of the read',
    ]);
    expect(JSON.stringify([error, error.message])).not.toContain(gone.toHexString());
    expect(await posts().select('title').all()).toEqual([{ title: 'Hi' }, { title: 'Hi' }]);
  });

  it('is named without its _id, and without reading the key, when select leaves them out', async () => {
    await stored('posts').insertOne(post);

    const withoutId = await failureOf(posts().select('title').include('author').first());
    expect(withoutId.message).toContain(
      "Failed to include relation author of a document in collection 'posts': the relation is required",
    );
    expect(withoutId.details).toEqual(related);
    expect(withoutId.nextActions[0]).toMatchObject({
      label: 'To learn which document it is, add its id to the select and read again',
    });

    const withId = await failureOf(posts().select('id').include('author').first());
    expect(withId.details).toEqual(named);
  });

  it.each([
    ['is missing', { _id: postId, title: 'Hi' }],
    ['is null', { ...post, author_id: null }],
    ['has another type', { ...post, author_id: 'ada' }],
  ])('fails for the key itself when the key was read and %s', async (_what, document) => {
    await stored('posts').insertOne(document);

    const error = await failureOf(posts().include('author').first());

    expect(error.details).toMatchObject({
      collection: 'posts',
      path: 'author_id',
      documentId: postId.toHexString(),
    });
    expect(error.details).not.toHaveProperty('relation');
    expect(error.message).toContain('Failed to decode field author_id');
  });

  it('fails when the document is of another variant than the relation refers to', async () => {
    const sale = { _id: postId, sellerCode: 'a' };
    await stored('sales').insertOne(sale);
    await stored('parties').insertOne({ _id: authorId, kind: 'company', code: 'a' });

    const sales = database().orm.sales.include('seller');
    const error = await failureOf(sales.first());
    expect(error.details).toMatchObject({ relation: 'seller', relatedModel: 'Person' });

    await stored('parties').replaceOne({}, { kind: 'person', code: 'a' });
    expect(await sales.first()).toMatchObject({ seller: { code: 'a' } });
  });

  it('fails for the related document when that exists and does not fit', async () => {
    await stored('users').insertOne({ _id: gone, name: 5 });
    await stored('posts').insertOne(post);

    const error = await failureOf(posts().include('author').first());

    expect(error.details).toMatchObject({
      collection: 'users',
      path: 'name',
      documentId: gone.toHexString(),
    });
  });

  it('fails a prepared read', async () => {
    await stored('posts').insertOne(post);
    const db = database();
    const statement = await db.prepare({ id: 'mongo/objectId@1' }, (p) =>
      db.orm.posts.where({ id: p.id }).include('author').prepared.first(),
    );

    const error = await failureOf(
      statement.query(await db.runtime(), { id: postId.toHexString() }),
    );

    expect(error.details).toEqual(named);
  });

  it('says that the types differ when the key can never equal the id', async () => {
    await stored('users').insertOne({ _id: authorId, name: 'Ada' });
    await stored('comments').insertOne({ authorId: authorId.toHexString() });

    const error = await failureOf(database().orm.comments.include('author').first());

    expect(error.details).toMatchObject({ relation: 'author', path: 'authorId' });
    expect(error.nextActions.map(({ label }) => label)).toEqual([
      'Give authorId and the id of User the same type, in the schema and in the stored documents. One is stored as string and the other as objectId, which are never equal, so this include fails for every document',
      'Leave the include out of the read',
    ]);
  });

  it('fails updateAll after the write, and says that the write is stored', async () => {
    await stored('posts').insertOne(post);

    const error = await failureOf(
      posts().where(all()).include('author').updateAll({ title: 'New' }).toArray(),
    );

    expect(error.details).toEqual({ ...named, write: 'applied' });
    expect(await stored('posts').findOne()).toMatchObject({ title: 'New' });
  });

  it('fails deleteAll before it deletes anything, and claims no write', async () => {
    await stored('posts').insertOne(post);

    const error = await failureOf(posts().where(all()).include('author').deleteAll().toArray());

    expect(error.details).toEqual(named);
    expect(await stored('posts').countDocuments()).toBe(1);
  });
});

describe('an include of a relation that may be absent', () => {
  it('reads the document, or null when it is gone, over a required and an optional key', async () => {
    await stored('users').insertOne({ _id: authorId, name: 'Ada' });
    await stored('posts').insertMany([
      { _id: new ObjectId(), title: '1', author_id: authorId, editorId: authorId },
      { _id: new ObjectId(), title: '2', author_id: gone, editorId: gone },
      { _id: new ObjectId(), title: '3', author_id: gone },
    ]);

    const rows = await posts()
      .select('title')
      .orderBy({ title: 1 })
      .include('formerAuthor')
      .include('editor')
      .all();

    const ada = { id: authorId.toHexString(), name: 'Ada' };
    expect(rows).toEqual([
      { title: '1', formerAuthor: ada, editor: ada },
      { title: '2', formerAuthor: null, editor: null },
      { title: '3', formerAuthor: null, editor: null },
    ]);
  });

  it('is typed with null, and a required relation without it', () => {
    type Row<Read extends (...args: never) => PromiseLike<unknown>> = NonNullable<
      Awaited<ReturnType<Read>>
    >;
    const author = posts().include('author');
    const formerAuthor = posts().include('formerAuthor');
    type Ada = { id: string; name: string };
    expectTypeOf<Row<typeof author.first>['author']>().toEqualTypeOf<Ada>();
    expectTypeOf<Row<typeof formerAuthor.first>['formerAuthor']>().toEqualTypeOf<Ada | null>();
    // @ts-expect-error a create still needs the key, although the relation is optional
    expectTypeOf(() => posts().create({ title: 'Hi' })).toBeFunction();
  });

  it('reads null on the side of a one-to-one relation without the key', async () => {
    await stored('users').insertOne({ _id: authorId, name: 'Ada' });
    expect(await database().orm.users.include('profile').first()).toMatchObject({ profile: null });
  });
});
