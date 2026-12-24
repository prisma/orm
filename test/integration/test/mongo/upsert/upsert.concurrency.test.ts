import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollections, ormOver, startServer, type UpsertServer } from './setup';

const ROUNDS = 50;
const SIMULTANEOUS = 4;

type Orm = ReturnType<typeof ormOver>['orm'];

const values = { int32: 0, int64: 0n, double: 0, decimal: '0', tags: [], items: [] };

const upsertDoc = (docs: Orm['docs'], id: string) =>
  docs.upsert({ create: { ...values, id, key: id }, update: (u) => [u.int32.inc(1)] });

const cases: Record<
  string,
  { collection: string; write: (orm: Orm, id: string) => Promise<unknown> }
> = {
  _id: { collection: 'docs', write: ({ docs }, id) => upsertDoc(docs.where({ id }), id) },
  'a unique field': {
    collection: 'docs',
    write: ({ docs }, id) => upsertDoc(docs.where({ key: id }), id),
  },
  'a unique field and another condition': {
    collection: 'docs',
    write: ({ docs }, id) => upsertDoc(docs.where({ key: id }).where({ double: 0 }), id),
  },
  'a unique field through variant()': {
    collection: 'tasks',
    write: ({ tasks }, code) =>
      tasks
        .variant('bug')
        .where({ code })
        .upsert({
          create: { code, count: 0, severity: 'low' } as never,
          update: (u) => [u.count.inc(1)],
        }),
  },
};

describe('simultaneous Mongo upserts', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let server: UpsertServer;

  beforeAll(async () => {
    server = await startServer();
    await createCollections(server.client, 'race', { validators: true });
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(() => server?.stop(), timeouts.spinUpMongoMemoryServer);

  async function race(mongoClient: MongoClient, { collection, write }: (typeof cases)[string]) {
    const outcomes: string[] = [];
    const { orm } = ormOver(mongoClient, 'race', [
      {
        name: 'outcomes',
        familyId: 'mongo',
        activityEnded: async (_activity, result) => {
          outcomes.push(result.outcome);
        },
      },
    ]);
    const ids = Array.from({ length: ROUNDS }, () => new ObjectId().toHexString());
    for (const id of ids) {
      await Promise.all(Array.from({ length: SIMULTANEOUS }, () => write(orm, id)));
    }
    const counted = await server.client
      .db('race')
      .collection(collection)
      .aggregate([
        { $match: { $expr: { $in: [{ $ifNull: ['$code', '$key'] }, ids] } } },
        { $group: { _id: { $ifNull: ['$int32', '$count'] }, documents: { $sum: 1 } } },
      ])
      .toArray();
    return { counted, outcomes };
  }

  const everyCountRight = [{ _id: SIMULTANEOUS - 1, documents: ROUNDS }];

  it.each(Object.entries(cases))('on one new key all succeed, by %s', async (_, each) => {
    expect((await race(server.client, each)).counted).toEqual(everyCountRight);
  });

  it('middleware sees each refused insert as a statement of its own', async () => {
    const { outcomes } = await race(server.client, cases['_id'] ?? expect.unreachable());
    const refused = outcomes.filter((outcome) => outcome === 'failed').length;
    // Of 800 such calls, 586 were refused when this was measured, so none of these 200 being refused means the race did not happen.
    expect(refused).toBeGreaterThan(0);
    expect(outcomes).toHaveLength(ROUNDS * SIMULTANEOUS + refused);
  });

  it.each(['onRow', 'activityEnded'] as const)(
    'a duplicate key that %s throws reaches the caller, and the update is applied once',
    async (hook) => {
      const id = new ObjectId().toHexString();
      await upsertDoc(ormOver(server.client, 'race').orm.docs.where({ id }), id);
      const audit = server.client.db('race').collection<{ _id: string }>('audit');
      await audit.insertOne({ _id: id });
      let statements = 0;
      const failing = async () => {
        await audit.insertOne({ _id: id });
      };
      const { orm } = ormOver(server.client, 'race', [
        {
          name: 'audit',
          familyId: 'mongo',
          activityStarted: async () => {
            statements++;
          },
          [hook]: failing,
        },
      ]);
      await expect(upsertDoc(orm.docs.where({ id }), id)).rejects.toMatchObject({
        code: 11000,
        message: expect.stringContaining('race.audit'),
      });
      const stored = await server.client
        .db('race')
        .collection<{ _id: string; int32: number }>('docs')
        .findOne({ _id: id });
      expect({ statements, int32: stored?.int32 }).toEqual({ statements: 1, int32: 1 });
    },
  );

  it('succeeds with a client that does not promote BSON values', async () => {
    const client = new MongoClient(server.uri, { promoteValues: false });
    try {
      expect((await race(client, cases['_id'] ?? expect.unreachable())).counted).toEqual(
        everyCountRight,
      );
    } finally {
      await client.close();
    }
  });
});
