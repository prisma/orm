import {
  MongoFieldFilter,
  type MongoFilterExpr,
  MongoOrExpr,
} from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollections, ormOver, startServer, type UpsertServer } from './setup';

const ROUNDS = 50;
const SIMULTANEOUS = 4;

type Orm = ReturnType<typeof ormOver>['orm'];

interface Case {
  readonly collection: string;
  readonly write: (orm: Orm, key: string) => Promise<unknown>;
}

const values = { int32: 0, int64: 0n, double: 0, decimal: '0', tags: [], items: [] };

const upsertDoc = (docs: Orm['docs'], key: string, id = new ObjectId().toHexString()) =>
  docs.upsert({ create: { ...values, id, key }, update: (u) => [u.int32.inc(1)] });

const byFilter = (filterOn: (id: string) => MongoFilterExpr): Case => ({
  collection: 'docs',
  write: ({ Doc: docs }, id) => upsertDoc(docs.where(filterOn(id)), id, id),
});

const settledByMongo: Record<string, Case> = {
  '$in with one _id': byFilter((id) => MongoFieldFilter.in('id', [id])),
  '$all with one _id': byFilter((id) => MongoFieldFilter.of('id', '$all', [id])),
  '$or with one branch on _id': byFilter((id) => MongoOrExpr.of([MongoFieldFilter.eq('id', id)])),
  _id: { collection: 'docs', write: ({ Doc: docs }, id) => upsertDoc(docs.where({ id }), id, id) },
  'a unique field': {
    collection: 'docs',
    write: ({ Doc: docs }, key) => upsertDoc(docs.where({ key }), key),
  },
  'the fields of a compound unique index': {
    collection: 'accounts',
    write: ({ Account: accounts }, key) =>
      accounts.where({ owner: 'me', name: key }).upsert({
        create: {
          id: new ObjectId().toHexString(),
          owner: 'me',
          name: key,
          balance: 0,
        },
        update: (u) => [u.balance.inc(1)],
      }),
  },
};

/** The example of the `prisma-8` skill: an application that looks at a document before it changes it. */
async function openAccount({ Account: accounts }: Orm, id: string, owner: string) {
  try {
    return await accounts.create({ id, owner, name: id, balance: 0 });
  } catch (error) {
    const duplicate = error instanceof Error && 'code' in error && error.code === 11000;
    if (!duplicate) throw error;
  }
  const found = await accounts.where({ id }).first();
  if (found?.owner !== owner) throw new Error(`Account ${id} belongs to somebody else`);
  return accounts.where({ id, owner }).updateFirst((u) => [u.balance.inc(1)]);
}

const leftToTheCaller: Record<string, Case & { readonly keyPattern: Record<string, 1> }> = {
  '$in with two values of _id': {
    ...byFilter((id) => MongoFieldFilter.in('id', [id, `${id}-other`])),
    keyPattern: { _id: 1 },
  },
  '_id and another condition': {
    collection: 'docs',
    write: ({ Doc: docs }, id) => upsertDoc(docs.where({ id }).where({ double: 0 }), id, id),
    keyPattern: { _id: 1 },
  },
  'a unique field and another condition': {
    collection: 'docs',
    write: ({ Doc: docs }, key) => upsertDoc(docs.where({ key }).where({ double: 0 }), key),
    keyPattern: { key: 1 },
  },
  'a unique field, when every create gives the same _id': {
    collection: 'docs',
    write: ({ Doc: docs }, key) => upsertDoc(docs.where({ key }), key, key),
    keyPattern: { _id: 1 },
  },
  'a unique field through variant()': {
    collection: 'tasks',
    write: ({ Task: tasks }, code) =>
      tasks
        .variant('bug')
        .where({ code })
        .upsert({
          create: { code, count: 0, severity: 'low' } as never,
          update: (u) => [u.count.inc(1)],
        }),
    keyPattern: { code: 1 },
  },
  '_id of a model without another required field': {
    collection: 'memos',
    write: ({ Memo: memos }, id) =>
      memos.where({ id }).upsert({ create: { id, visits: 0 }, update: (u) => [u.visits.inc(1)] }),
    keyPattern: { _id: 1 },
  },
};

describe('simultaneous Mongo upserts of one new key', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let server: UpsertServer;

  beforeAll(async () => {
    server = await startServer();
    await createCollections(server.client, 'race', { validators: true });
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(() => server?.stop(), timeouts.spinUpMongoMemoryServer);

  /** Runs the calls for `ROUNDS` keys, or for more until `enough` errors came, and sends each refused call again until it succeeds, as an application may. */
  async function race({ collection, write }: Case, enough = 0) {
    let statements = 0;
    const { orm } = ormOver(server.client, 'race', [
      {
        name: 'statements',
        familyId: 'mongo',
        activityStarted: async () => {
          statements++;
        },
      },
    ]);
    const errors: unknown[] = [];
    let calls = 0;
    const untilStored = async (key: string): Promise<void> => {
      calls++;
      try {
        await write(orm, key);
      } catch (error) {
        errors.push(error);
        if (errors.length > ROUNDS * SIMULTANEOUS) throw error;
        await untilStored(key);
      }
    };
    const keys: string[] = [];
    while (keys.length < ROUNDS || (errors.length < enough && keys.length < ROUNDS * 20)) {
      const key = new ObjectId().toHexString();
      keys.push(key);
      await Promise.all(Array.from({ length: SIMULTANEOUS }, () => untilStored(key)));
    }
    const counted = await server.client
      .db('race')
      .collection<{ _id: unknown }>(collection)
      .aggregate([
        {
          $match: {
            $or: ['_id', 'key', 'code', 'name'].map((field) => ({ [field]: { $in: keys } })),
          },
        },
        {
          $group: {
            _id: { $ifNull: ['$int32', '$count', '$visits', '$balance'] },
            documents: { $sum: 1 },
          },
        },
      ])
      .toArray();
    return { counted, errors, calls, statements, documents: keys.length };
  }

  const everyCountRight = (documents: number) => [{ _id: SIMULTANEOUS - 1, documents }];

  it.each(Object.entries(settledByMongo))('all succeed, by %s', async (_, each) => {
    const { counted, errors, statements, documents } = await race(each);
    expect(errors).toEqual([]);
    expect(counted).toEqual(everyCountRight(documents));
    expect(statements).toBe(ROUNDS * SIMULTANEOUS);
  });

  it('an application that has to look first uses create, and changes no document of another owner', async () => {
    const { orm } = ormOver(server.client, 'race');
    const ids = Array.from({ length: ROUNDS }, () => new ObjectId().toHexString());
    for (const id of ids) {
      const calls = ['me', 'you', 'me', 'you', 'me', 'you'].map(async (owner) => ({
        owner,
        account: await openAccount(orm, id, owner).catch((error: Error) => error.message),
      }));
      const results = await Promise.all(calls);
      const stored = await orm.accounts.where({ id }).first();
      for (const { owner, account } of results) {
        if (owner === stored?.owner) expect(account).toMatchObject({ id, owner });
        else expect(account).toBe(`Account ${id} belongs to somebody else`);
      }
      expect(stored).toMatchObject({ balance: 2 });
    }
  });

  it.each(Object.entries(leftToTheCaller))(
    'a refused call gives its caller the error, which names the index, by %s',
    async (_, { keyPattern, ...each }) => {
      const { counted, errors, calls, statements, documents } = await race(each, 1);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors).toEqual(
        errors.map(() => expect.objectContaining({ code: 11000, keyPattern })),
      );
      expect(counted).toEqual(everyCountRight(documents));
      expect(statements).toBe(calls);
    },
  );
});
