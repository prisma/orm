import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../_harness/mongo';

const User = model('User', {
  collection: 'users',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    name: field.scalar(type.String()),
    legacyPosts: field.scalar(type.String()).mongo({ field: 'posts' }),
  },
  relations: { posts: rel.hasMany('Post', { from: 'id', to: 'authorId' }) },
});

const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    kind: field.scalar(type.String()),
    title: field.scalar(type.String()),
    authorId: field.scalar(type.ObjectId()).mongo({ field: 'author' }),
    editorId: field.scalar(type.ObjectId()).mongo({ field: 'editor' }),
    ownerId: field.scalar(type.ObjectId()),
  },
  relations: {
    author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }),
    editor: rel.belongsTo(User, { from: 'editorId', to: User.ref('id'), optional: true }),
    owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }),
  },
  discriminator: { field: 'kind', variants: { Video: { value: 'video' } } },
});

const Video = model('Video', {
  collection: 'posts',
  base: Post,
  fields: { ownerNote: field.scalar(type.String()).mongo({ field: 'owner' }) },
});

const Task = model('Task', {
  collection: 'tasks',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    kind: field.scalar(type.String()),
    ownerId: field.scalar(type.ObjectId()),
    testerId: field.scalar(type.ObjectId()),
  },
  relations: {
    owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id'), optional: true }),
    tester: rel.belongsTo(User, { from: 'testerId', to: User.ref('id'), optional: true }),
  },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});

const Bug = model('Bug', {
  collection: 'tasks',
  base: Task,
  fields: {
    owner: field.scalar(type.String()),
    tester: field.scalar(type.String()).mongo({ field: 'tester_note' }),
  },
});

const contract = defineContract({ models: { User, Post, Video, Task, Bug } });
type Contract = typeof contract;
const contractJson = new MongoContractSerializer().serializeContract(contract);

const adaId = '000000000000000000000001';
const bobId = '000000000000000000000002';
const missingId = '000000000000000000000009';
const firstId = '00000000000000000000000a';
const secondId = '00000000000000000000000b';

const ada = { id: adaId, name: 'Zed Ada', legacyPosts: 'ada-legacy' };
const bob = { id: bobId, name: 'Abe Bob', legacyPosts: 'bob-legacy' };
const first = {
  id: firstId,
  kind: 'video',
  title: 'First',
  authorId: adaId,
  editorId: bobId,
  ownerId: adaId,
  ownerNote: 'note-1',
};
const second = {
  id: secondId,
  kind: 'video',
  title: 'Second',
  authorId: bobId,
  editorId: missingId,
  ownerId: bobId,
  ownerNote: 'note-2',
};

function withPosts(
  fn: Parameters<typeof withMongoPort<Contract>>[1],
): ReturnType<typeof withMongoPort> {
  return withMongoPort<Contract>({ contractJson }, async (context) => {
    await context.mongoDb.collection('users').insertMany([
      { _id: new ObjectId(adaId), name: ada.name, posts: ada.legacyPosts },
      { _id: new ObjectId(bobId), name: bob.name, posts: bob.legacyPosts },
    ]);
    await context.mongoDb.collection('posts').insertMany(
      [first, second].map((post) => ({
        _id: new ObjectId(post.id),
        kind: post.kind,
        title: post.title,
        author: new ObjectId(post.authorId),
        editor: new ObjectId(post.editorId),
        ownerId: new ObjectId(post.ownerId),
        owner: post.ownerNote,
      })),
    );
    await fn(context);
  });
}

describe('include() of a relation whose name a stored field has', () => {
  it(
    'returns the field and the relation, with and without select, whichever fields clash',
    () =>
      withPosts(async ({ db }) => {
        const posts = db.posts.orderBy({ id: 1 });
        expect({
          toOne: await posts.include('author').all().toArray(),
          toMany: await db.users.orderBy({ id: 1 }).include('posts').all().toArray(),
          selected: await posts.select('title', 'authorId').include('author').all().toArray(),
          notSelected: await posts.select('title').include('author').all().toArray(),
          twoIncludesOneWithoutRelated: await posts
            .select('authorId', 'editorId')
            .include('author')
            .include('editor')
            .all()
            .toArray(),
          variantFieldFromBase: await posts.include('owner').all().toArray(),
          variantField: await posts.variant('video').include('owner').all().toArray(),
        }).toEqual({
          toOne: [
            { ...first, author: ada },
            { ...second, author: bob },
          ],
          toMany: [
            { ...ada, posts: [first] },
            { ...bob, posts: [second] },
          ],
          selected: [
            { title: 'First', authorId: adaId, author: ada },
            { title: 'Second', authorId: bobId, author: bob },
          ],
          notSelected: [
            { title: 'First', author: ada },
            { title: 'Second', author: bob },
          ],
          twoIncludesOneWithoutRelated: [
            { authorId: adaId, editorId: bobId, author: ada, editor: bob },
            { authorId: bobId, editorId: missingId, author: bob, editor: null },
          ],
          variantFieldFromBase: [
            { ...first, owner: ada },
            { ...second, owner: bob },
          ],
          variantField: [
            { ...first, owner: ada },
            { ...second, owner: bob },
          ],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'sorts by the stored field, not by the related document',
    () =>
      withPosts(async ({ db }) => {
        const titles = async (direction: 1 | -1) =>
          (
            await db.posts
              .select('title')
              .orderBy({ editorId: direction })
              .include('editor')
              .all()
              .toArray()
          ).map((row) => row.title);
        expect([await titles(1), await titles(-1)]).toEqual([
          ['First', 'Second'],
          ['Second', 'First'],
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'returns the relation when a variant has a field of the same name, whatever stores the field',
    () =>
      withPosts(async ({ db, mongoDb }) => {
        await mongoDb.collection('tasks').insertMany([
          {
            _id: new ObjectId(firstId),
            kind: 'bug',
            ownerId: new ObjectId(adaId),
            testerId: new ObjectId(bobId),
            owner: 'owner-1',
            tester_note: 'tester-1',
          },
          {
            _id: new ObjectId(secondId),
            kind: 'bug',
            ownerId: new ObjectId(missingId),
            testerId: new ObjectId(missingId),
            owner: 'owner-2',
            tester_note: 'tester-2',
          },
        ]);
        const task = { id: firstId, kind: 'bug', ownerId: adaId, testerId: bobId };
        const orphan = { id: secondId, kind: 'bug', ownerId: missingId, testerId: missingId };
        const ownerRows = [
          { ...task, owner: ada, tester: 'tester-1' },
          { ...orphan, owner: null, tester: 'tester-2' },
        ];
        const testerRows = [
          { ...task, owner: 'owner-1', tester: bob },
          { ...orphan, owner: 'owner-2', tester: null },
        ];
        const tasks = db.tasks.orderBy({ id: 1 });
        const bugs = tasks.variant('bug');
        expect({
          ownerFromBase: await tasks.include('owner').all().toArray(),
          ownerFromVariant: await bugs.include('owner').all().toArray(),
          testerFromBase: await tasks.include('tester').all().toArray(),
          testerFromVariant: await bugs.include('tester').all().toArray(),
        }).toEqual({
          ownerFromBase: ownerRows,
          ownerFromVariant: ownerRows,
          testerFromBase: testerRows,
          testerFromVariant: testerRows,
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
