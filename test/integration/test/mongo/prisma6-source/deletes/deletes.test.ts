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

// These two functions are the examples of the `prisma-8` skill, `references/queries-mongo.md`, "Deleting a document that others refer to" and "Changing a value that others refer to". Change both together.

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
  if ((await runtime.query(db.query.rawCommand(holds)).toArray()).length > 0) {
    throw new Error(`User ${id} is on hold`);
  }

  await db.orm.Attachment.where(MongoFieldFilter.in('postId', postIds)).deleteAndCount();
  await db.orm.Post.where(MongoFieldFilter.in('id', postIds)).deleteAndCount();
  const audits = new RawDeleteManyCommand('Audit', { userId: new ObjectId(id) });
  await runtime.execute(db.query.rawCommand(audits));
  await db.orm.Comment.where({ authorId: id }).updateAndCount({ authorId: null });
  await db.orm.User.where({ id }).deleteAndCount();
}

async function renameTeam(db: MongoClient<Contract>, id: string, slug: string): Promise<void> {
  const team = await db.orm.Team.where({ id }).first();
  if (!team) {
    throw new Error(`There is no team ${id}`);
  }
  const oldSlug = team.slug ?? null;
  if (oldSlug !== null && (await db.orm.Domain.where({ teamSlug: oldSlug }).first())) {
    throw new Error(`Team ${id} has a domain`);
  }

  if (!(await db.orm.Team.where({ id, slug: oldSlug }).updateFirst({ slug }))) {
    throw new Error(`Team ${id} was changed or deleted at the same time`);
  }
  if (oldSlug !== null) {
    await db.orm.Member.where({ teamSlug: oldSlug }).updateAndCount({ teamSlug: slug });
  }
}

const COLLECTIONS = [
  'User',
  'Post',
  'Attachment',
  'Report',
  'Comment',
  'Invoice',
  'Audit',
  'Hold',
  'Team',
  'Member',
  'Domain',
];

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
          Team: [],
          Member: [],
          Domain: [],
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

describe('a change of a value that other documents refer to', () => {
  async function storeTeams(mongoDb: Db) {
    const { insertedId: id } = await mongoDb.collection('Team').insertOne({ slug: 'red' });
    await mongoDb.collection('Team').insertOne({ slug: 'blue' });
    await mongoDb.collection('Member').insertMany([{ teamSlug: 'red' }, { teamSlug: 'blue' }]);
    return id.toHexString();
  }

  it(
    'moves the documents that refer to the old value',
    () =>
      withUser(async ({ db, mongoDb }) => {
        const id = await storeTeams(mongoDb);

        await renameTeam(db, id, 'green');

        const { Team, Member } = await everyDocument(mongoDb);
        expect({ Team, Member }).toEqual({
          Team: [
            { _id: expect.any(ObjectId), slug: 'green' },
            { _id: expect.any(ObjectId), slug: 'blue' },
          ],
          Member: [
            { _id: expect.any(ObjectId), teamSlug: 'green' },
            { _id: expect.any(ObjectId), teamSlug: 'blue' },
          ],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'changes nothing when another client renames the team after it was read',
    () =>
      withUser(async ({ mongoDb, client, contract }) => {
        const id = await storeTeams(mongoDb);
        const renameFirst: MongoMiddleware = {
          name: 'another-client',
          intercept: {
            async onQuery({ command }) {
              if (command.kind === 'findOneAndUpdate' && command.collection === 'Team') {
                await mongoDb
                  .collection('Team')
                  .updateOne({ slug: 'red' }, { $set: { slug: 'green' } });
                await mongoDb
                  .collection('Member')
                  .updateMany({ teamSlug: 'red' }, { $set: { teamSlug: 'green' } });
              }
              return undefined;
            },
          },
        };
        const db = mongo({
          contract,
          mongoClient: client,
          dbName: mongoDb.databaseName,
          middleware: [renameFirst],
        });

        await expect(renameTeam(db, id, 'yellow')).rejects.toThrow('at the same time');

        const { Team, Member } = await everyDocument(mongoDb);
        expect({ Team, Member }).toEqual({
          Team: [
            { _id: expect.any(ObjectId), slug: 'green' },
            { _id: expect.any(ObjectId), slug: 'blue' },
          ],
          Member: [
            { _id: expect.any(ObjectId), teamSlug: 'green' },
            { _id: expect.any(ObjectId), teamSlug: 'blue' },
          ],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it.each([
    { state: 'holds null', stored: { slug: null } },
    { state: 'is missing', stored: {} },
  ])(
    'leaves the documents without a key alone when the old value $state',
    ({ stored }) =>
      withUser(async ({ db, mongoDb }) => {
        const { insertedId } = await mongoDb.collection('Team').insertOne(stored);
        await mongoDb.collection('Member').insertMany([{ teamSlug: null }, {}]);
        await mongoDb.collection('Domain').insertOne({ teamSlug: null });
        const { Member, Domain } = await everyDocument(mongoDb);

        await renameTeam(db, insertedId.toHexString(), 'red');

        const after = await everyDocument(mongoDb);
        expect({ Team: after['Team'], Member: after['Member'], Domain: after['Domain'] }).toEqual({
          Team: [{ _id: insertedId, slug: 'red' }],
          Member,
          Domain,
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'changes nothing when the new value is taken',
    () =>
      withUser(async ({ db, mongoDb }) => {
        const id = await storeTeams(mongoDb);
        const before = await everyDocument(mongoDb);

        await expect(renameTeam(db, id, 'blue')).rejects.toThrow('E11000');

        expect(await everyDocument(mongoDb)).toEqual(before);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'changes nothing when a Restrict refuses it',
    () =>
      withUser(async ({ db, mongoDb }) => {
        const id = await storeTeams(mongoDb);
        await mongoDb.collection('Domain').insertOne({ teamSlug: 'red' });
        const before = await everyDocument(mongoDb);

        await expect(renameTeam(db, id, 'green')).rejects.toThrow('has a domain');

        expect(await everyDocument(mongoDb)).toEqual(before);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
