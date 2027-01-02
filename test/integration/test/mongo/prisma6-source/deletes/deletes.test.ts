import { ObjectId } from '@internal/mongo/bson';
import mongo, { type MongoClient } from '@internal/mongo/runtime';
import {
  MongoFieldFilter,
  RawAggregateCommand,
  RawDeleteManyCommand,
} from '@internal/mongo-query-ast/execution';
import type { MongoMiddleware } from '@internal/mongo-runtime';
import { timeouts } from '@repo/test-utils';
import type { Db, MongoClient as DriverClient } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { withMongoPort } from '../../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

// `deleteUser` is a copy of the example in the `prisma-8` skill, `references/queries-mongo.md`, section "Deletes and key changes that other documents depend on". When you change it here, change it there too.

async function deleteUser(db: MongoClient<Contract>, id: string): Promise<void> {
  if (!(await db.orm.User.where({ id }).first())) {
    throw new Error(`There is no user ${id}`);
  }
  const posts = await db.orm.Post.where({ authorId: id }).select('id').all();
  const postIds = posts.map((post) => post.id);

  if (await db.orm.Invoice.where({ userId: id }).first()) {
    throw new Error(`User ${id} has invoices`);
  }
  if (await db.orm.Report.where(MongoFieldFilter.in('postId', postIds)).first()) {
    throw new Error(`A post of user ${id} has reports`);
  }
  const runtime = await db.runtime();
  const holds = new RawAggregateCommand('Hold', [
    { $match: { userId: new ObjectId(id) } },
    { $limit: 1 },
  ]);
  if (await runtime.query(db.query.rawCommand(holds)).first()) {
    throw new Error(`User ${id} is on hold`);
  }

  await db.orm.Attachment.where(MongoFieldFilter.in('postId', postIds)).deleteAndCount();
  await db.orm.Post.where(MongoFieldFilter.in('id', postIds)).deleteAndCount();
  const audits = new RawDeleteManyCommand('Audit', { userId: new ObjectId(id) });
  await runtime.execute(db.query.rawCommand(audits));
  await db.orm.Comment.where({ authorId: id }).updateAndCount({ authorId: null });
  await db.orm.User.where({ id }).deleteAndCount();
}

const COLLECTIONS = ['User', 'Post', 'Attachment', 'Report', 'Comment', 'Invoice', 'Audit', 'Hold'];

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
    readonly client: DriverClient;
    readonly contract: Contract;
    readonly userId: ObjectId;
    readonly postId: ObjectId;
  }) => Promise<void>,
): Promise<void> {
  return withMongoPort<Contract>({ contractJson }, async ({ client, contract, mongoDb }) => {
    const db = mongo({ contract, mongoClient: client, dbName: mongoDb.databaseName });
    await run({ db, mongoDb, client, contract, ...(await storeUser(mongoDb, 'Ada')) });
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
          Hold: [],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it.each([
    { blocker: 'Invoice', message: 'has invoices' },
    { blocker: 'Report', message: 'has reports' },
    { blocker: 'Hold', message: 'is on hold' },
  ])(
    'changes nothing when a document of $blocker refuses it',
    ({ blocker, message }) =>
      withUser(async ({ db, mongoDb, userId, postId }) => {
        await mongoDb.collection(blocker).insertOne(blocker === 'Report' ? { postId } : { userId });
        const before = await everyDocument(mongoDb);

        await expect(deleteUser(db, userId.toHexString())).rejects.toThrow(message);

        expect(await everyDocument(mongoDb)).toEqual(before);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'changes nothing for a user that does not exist',
    () =>
      withUser(async ({ db, mongoDb }) => {
        const gone = new ObjectId();
        await mongoDb.collection('Comment').insertOne({ authorId: gone });
        const before = await everyDocument(mongoDb);

        await expect(deleteUser(db, gone.toHexString())).rejects.toThrow('There is no user');

        expect(await everyDocument(mongoDb)).toEqual(before);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'leaves a post that another client adds after the checks',
    () =>
      withUser(async ({ mongoDb, client, contract, userId }) => {
        const late = { _id: new ObjectId(), authorId: userId };
        const addLatePost: MongoMiddleware = {
          name: 'another-client',
          intercept: {
            async onExecute({ command }) {
              if (command.kind === 'deleteMany' && command.collection === 'Attachment') {
                await mongoDb.collection('Post').insertOne(late);
              }
              return undefined;
            },
          },
        };
        const db = mongo({
          contract,
          mongoClient: client,
          dbName: mongoDb.databaseName,
          middleware: [addLatePost],
        });

        await deleteUser(db, userId.toHexString());

        expect(await mongoDb.collection('Post').find().toArray()).toEqual([late]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
