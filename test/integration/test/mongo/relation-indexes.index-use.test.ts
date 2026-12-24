import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import { type Db, type Document, ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../_harness/mongo';

const User = model('User', {
  collection: 'users',
  fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }) },
  relations: {
    posts: rel.hasMany('Post', { from: 'id', to: 'authorId' }),
    reviewed: rel.hasMany('Post', { from: 'id', to: 'reviewerId' }),
    edited: rel.hasMany('Article', { from: 'id', to: 'editorId' }),
    profile: rel.hasOne('Profile', { from: 'id', to: 'userId' }),
  },
});

const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    kind: field.scalar(type.String()),
    authorId: field.scalar(type.ObjectId()),
    reviewerId: field.scalar(type.ObjectId()),
  },
  relations: {
    author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }),
    reviewer: rel.belongsTo(User, { from: 'reviewerId', to: User.ref('id'), index: false }),
  },
  discriminator: { field: 'kind', variants: { Article: { value: 'article' } } },
});

const Article = model('Article', {
  base: Post,
  fields: { editorId: field.scalar(type.ObjectId()) },
  relations: { editor: rel.belongsTo(User, { from: 'editorId', to: User.ref('id') }) },
});

const Profile = model('Profile', {
  collection: 'profiles',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    userId: field.scalar(type.ObjectId()).optional(),
  },
  relations: { user: rel.belongsTo(User, { from: 'userId', to: User.ref('id') }) },
});

const contract = defineContract({ models: { User, Post, Article, Profile } });
const contractJson = new MongoContractSerializer().serializeContract(contract);

/** Every index an explain output names, wherever the server's engine puts it. */
function indexesIn(explained: unknown): readonly string[] {
  if (Array.isArray(explained)) return explained.flatMap(indexesIn);
  if (typeof explained !== 'object' || explained === null) return [];
  return Object.entries(explained).flatMap(([key, value]) => {
    if (key === 'indexName' && typeof value === 'string') return [value];
    if (key === 'indexesUsed' && Array.isArray(value)) return value.map(String);
    return indexesIn(value);
  });
}

/** The indexes the aggregation `run` sends to `users` uses, by the server's explain of that same pipeline. */
async function indexesUsedBy(mongoDb: Db, run: () => Promise<unknown>): Promise<readonly string[]> {
  await mongoDb.command({ profile: 2 });
  await run();
  await mongoDb.command({ profile: 0 });
  const [profiled] = await mongoDb
    .collection('system.profile')
    .find({ ns: `${mongoDb.databaseName}.users`, 'command.aggregate': 'users' })
    .toArray();
  await mongoDb.collection('system.profile').drop();
  const pipeline = profiled?.['command']['pipeline'] as Document[] | undefined;
  if (pipeline === undefined) throw new Error('the include sent no aggregation to users');
  const explained = await mongoDb.collection('users').aggregate(pipeline).explain('executionStats');
  return [...new Set(indexesIn(explained))].filter((name) => name !== '_id_');
}

describe('the index a relation gets', () => {
  it(
    'serves an include of a to-many relation, of a relation on a variant and of an optional one-to-one, and index: false leaves an include without one',
    () =>
      withMongoPort<typeof contract>({ contractJson }, async ({ db, mongoDb }) => {
        const userIds = Array.from({ length: 20 }, () => new ObjectId());
        await mongoDb.collection('users').insertMany(userIds.map((_id) => ({ _id })));
        await mongoDb.collection('posts').insertMany(
          userIds.flatMap((userId) =>
            Array.from({ length: 5 }, () => ({
              kind: 'article',
              authorId: userId,
              reviewerId: userId,
              editorId: userId,
            })),
          ),
        );
        await mongoDb.collection('profiles').insertMany(userIds.map((userId) => ({ userId })));

        expect({
          posts: await indexesUsedBy(mongoDb, () => db.users.include('posts').all().toArray()),
          reviewed: await indexesUsedBy(mongoDb, () =>
            db.users.include('reviewed').all().toArray(),
          ),
          edited: await indexesUsedBy(mongoDb, () => db.users.include('edited').all().toArray()),
          profile: await indexesUsedBy(mongoDb, () => db.users.include('profile').all().toArray()),
        }).toEqual({
          posts: ['authorId_1'],
          reviewed: [],
          edited: ['editorId_1'],
          profile: ['userId_1'],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
