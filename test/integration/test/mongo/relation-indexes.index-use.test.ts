import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, index, model, rel, type } from '@internal/mongo/contract-builder';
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
    owned: rel.hasMany('Article', { from: 'id', to: 'ownerId' }),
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
  fields: { editorId: field.scalar(type.ObjectId()), ownerId: field.scalar(type.ObjectId()) },
  relations: {
    editor: rel.belongsTo(User, { from: 'editorId', to: User.ref('id') }),
    owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }),
  },
  indexes: [index({ ownerId: 1 }, { name: 'article_owner' })],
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

/** The most documents one stage of an explain output read from its collection. */
function documentsReadIn(explained: unknown): number {
  if (Array.isArray(explained)) return Math.max(0, ...explained.map(documentsReadIn));
  if (typeof explained !== 'object' || explained === null) return 0;
  return Math.max(
    0,
    ...Object.entries(explained).map(([key, value]) =>
      key === 'totalDocsExamined' ? Number(value) : documentsReadIn(value),
    ),
  );
}

/** Calls `run`, finds in the profiler the aggregation that it sent to `users`, and returns the server's explain output for it. */
async function explainOf(mongoDb: Db, run: () => Promise<unknown>): Promise<unknown> {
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
  return mongoDb.collection('users').aggregate(pipeline).explain('executionStats');
}

function indexesUsedIn(explained: unknown): readonly string[] {
  return [...new Set(indexesIn(explained))].filter((name) => name !== '_id_');
}

async function indexesUsedBy(mongoDb: Db, run: () => Promise<unknown>): Promise<readonly string[]> {
  return indexesUsedIn(await explainOf(mongoDb, run));
}

describe('the index a relation gets', () => {
  it(
    'serves an include of a to-many relation, of a relation on a variant and of an optional one-to-one; the index a variant writes serves its relation, and index: false leaves an include without one',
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
              ownerId: userId,
            })),
          ),
        );
        await mongoDb.collection('profiles').insertMany(userIds.map((userId) => ({ userId })));
        const edited = await explainOf(mongoDb, () => db.users.include('edited').all().toArray());
        const owned = await explainOf(mongoDb, () => db.users.include('owned').all().toArray());

        expect({
          posts: await indexesUsedBy(mongoDb, () => db.users.include('posts').all().toArray()),
          reviewed: await indexesUsedBy(mongoDb, () =>
            db.users.include('reviewed').all().toArray(),
          ),
          edited: { indexes: indexesUsedIn(edited), read: documentsReadIn(edited) },
          owned: { indexes: indexesUsedIn(owned), read: documentsReadIn(owned) },
          profile: await indexesUsedBy(mongoDb, () => db.users.include('profile').all().toArray()),
        }).toEqual({
          posts: ['authorId_1'],
          reviewed: [],
          edited: { indexes: ['editorId_1'], read: 100 },
          owned: { indexes: ['article_owner'], read: 100 },
          profile: ['userId_1'],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('the index a relation gets in collections with a default collation', () => {
  const collation = { locale: 'en', strength: 2 } as const;
  const simple = { locale: 'simple' } as const;
  const text = () => field.scalar(type.String());

  const Writer = model('Writer', {
    collection: 'users',
    collectionOptions: { collation },
    fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }), email: text() },
    relations: {
      notes: rel.hasMany('Note', { from: 'email', to: 'writerEmail' }),
      reviewed: rel.hasMany('Note', { from: 'email', to: 'reviewerEmail' }),
      edited: rel.hasMany('Note', { from: 'email', to: 'editorEmail' }),
    },
  });
  const Note = model('Note', {
    collection: 'notes',
    collectionOptions: { collation },
    fields: {
      id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
      writerEmail: text(),
      reviewerEmail: text(),
      editorEmail: text(),
    },
    relations: {
      writer: rel.belongsTo(Writer, { from: 'writerEmail', to: Writer.ref('email') }),
      reviewer: rel.belongsTo(Writer, {
        from: 'reviewerEmail',
        to: Writer.ref('email'),
        index: false,
      }),
      editor: rel.belongsTo(Writer, { from: 'editorEmail', to: Writer.ref('email') }),
    },
    indexes: [
      index({ writerEmail: 1 }, { name: 'writer_simple', collation: simple }),
      index({ reviewerEmail: 1 }, { name: 'reviewer_simple', collation: simple }),
      index(
        { editorEmail: 1 },
        {
          name: 'editor_written',
          collation: {
            ...collation,
            caseLevel: false,
            numericOrdering: false,
            maxVariable: 'punct',
          },
        },
      ),
    ],
  });
  const collated = defineContract({ models: { Writer, Note } });
  const collatedJson = new MongoContractSerializer().serializeContract(collated);

  it(
    'finds only the matching documents of an include, as an index does that writes out the defaults of its collation, while one with the simple collation reads them all',
    () =>
      withMongoPort<typeof collated>({ contractJson: collatedJson }, async ({ db, mongoDb }) => {
        const numbers = Array.from({ length: 20 }, (_, i) => i);
        await mongoDb
          .collection('users')
          .insertMany(numbers.map((i) => ({ email: `Writer${i}@example.com` })));
        await mongoDb.collection('notes').insertMany(
          numbers.flatMap((i) =>
            Array.from({ length: 5 }, () => ({
              writerEmail: `writer${i}@example.com`,
              reviewerEmail: `writer${i}@example.com`,
              editorEmail: `writer${i}@example.com`,
            })),
          ),
        );

        const notes = await explainOf(mongoDb, () => db.users.include('notes').all().toArray());
        const reviewed = await explainOf(mongoDb, () =>
          db.users.include('reviewed').all().toArray(),
        );
        const edited = await explainOf(mongoDb, () => db.users.include('edited').all().toArray());

        expect({
          notes: { indexes: indexesUsedIn(notes), read: documentsReadIn(notes) },
          reviewed: { read: documentsReadIn(reviewed) },
          edited: { indexes: indexesUsedIn(edited), read: documentsReadIn(edited) },
        }).toEqual({
          notes: { indexes: ['writerEmail_1'], read: 100 },
          reviewed: { read: 2000 },
          edited: { indexes: ['editor_written'], read: 100 },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
