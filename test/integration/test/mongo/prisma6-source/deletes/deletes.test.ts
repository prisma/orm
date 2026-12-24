import { ObjectId } from '@internal/mongo/bson';
import mongo, { type MongoClient } from '@internal/mongo/runtime';
import { MongoFieldFilter, RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { withMongoPort } from '../../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

/** The example of the `prisma-8` skill, `references/queries-mongo.md`, "Deleting a document that others refer to". Change both together. */
async function deleteUser(db: MongoClient<Contract>, id: string): Promise<void> {
  const posts = await db.orm.Post.where({ authorId: id }).select('id').all();
  const postIds = posts.map((post) => post.id);

  if (await db.orm.Invoice.where({ userId: id }).first()) {
    throw new Error(`User ${id} has invoices`);
  }
  if (await db.orm.Report.where(MongoFieldFilter.in('postId', postIds)).first()) {
    throw new Error(`A post of user ${id} has reports`);
  }

  await db.orm.Attachment.where(MongoFieldFilter.in('postId', postIds)).deleteAndCount();
  await db.orm.Post.where({ authorId: id }).deleteAndCount();
  const audits = new RawDeleteManyCommand('Audit', { userId: new ObjectId(id) });
  await (await db.runtime()).execute(db.query.rawCommand(audits));
  await db.orm.Comment.where({ authorId: id }).updateAndCount({ authorId: null });
  await db.orm.User.where({ id }).deleteAndCount();
}

const COLLECTIONS = ['User', 'Post', 'Attachment', 'Report', 'Comment', 'Invoice', 'Audit'];

async function storeUser(mongoDb: Db, name: string) {
  const { insertedId: userId } = await mongoDb.collection('User').insertOne({ name });
  const { insertedId: postId } = await mongoDb.collection('Post').insertOne({ authorId: userId });
  await mongoDb.collection('Attachment').insertOne({ postId });
  await mongoDb.collection('Comment').insertOne({ authorId: userId });
  await mongoDb.collection('Audit').insertOne({ userId });
  return { userId, postId };
}

async function everyDocument(mongoDb: Db) {
  const stored: Record<string, unknown[]> = {};
  for (const name of COLLECTIONS) {
    stored[name] = await mongoDb.collection(name).find().sort({ _id: 1 }).toArray();
  }
  return stored;
}

function withUser(
  run: (context: {
    readonly db: MongoClient<Contract>;
    readonly mongoDb: Db;
    readonly userId: ObjectId;
    readonly postId: ObjectId;
  }) => Promise<void>,
): Promise<void> {
  return withMongoPort<Contract>({ contractJson }, async ({ client, contract, mongoDb }) => {
    const db = mongo({ contract, mongoClient: client, dbName: mongoDb.databaseName });
    await run({ db, mongoDb, ...(await storeUser(mongoDb, 'Ada')) });
  });
}

describe('a delete that carries out the referential actions of a Prisma 6 schema', () => {
  it(
    'deletes, clears and leaves what the Prisma 6 client would',
    () =>
      withUser(async ({ db, mongoDb, userId }) => {
        const other = await storeUser(mongoDb, 'Grace');

        await deleteUser(db, userId.toHexString());

        expect(await everyDocument(mongoDb)).toEqual({
          User: [{ _id: other.userId, name: 'Grace' }],
          Post: [{ _id: other.postId, authorId: other.userId }],
          Attachment: [{ _id: expect.any(ObjectId), postId: other.postId }],
          Report: [],
          Comment: [
            { _id: expect.any(ObjectId), authorId: null },
            { _id: expect.any(ObjectId), authorId: other.userId },
          ],
          Invoice: [],
          Audit: [{ _id: expect.any(ObjectId), userId: other.userId }],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it.each([
    { blocker: 'Invoice', message: 'has invoices' },
    { blocker: 'Report', message: 'has reports' },
  ])(
    'changes nothing when a document of $blocker refuses it',
    ({ blocker, message }) =>
      withUser(async ({ db, mongoDb, userId, postId }) => {
        await mongoDb
          .collection(blocker)
          .insertOne(blocker === 'Invoice' ? { userId } : { postId });
        const before = await everyDocument(mongoDb);

        await expect(deleteUser(db, userId.toHexString())).rejects.toThrow(message);

        expect(await everyDocument(mongoDb)).toEqual(before);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
