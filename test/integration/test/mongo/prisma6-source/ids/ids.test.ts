import { readFileSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { BSON, Decimal128, Long } from 'mongodb';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { type MongoPortContext, withMongoPort } from '../../../_harness/mongo';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

/** The documents the Prisma 6.19.3 client stored, and one of `Session` that another program did, since that client cannot create a document whose id is ignored. */
const documents: Record<string, BSON.Document[]> = BSON.EJSON.parse(
  readFileSync(join(__dirname, '_fixture/documents.json'), 'utf-8'),
  { relaxed: false },
);

function withPrisma6Documents(
  run: (context: MongoPortContext<Contract>) => Promise<void>,
): Promise<void> {
  return withMongoPort<Contract>({ contractJson }, async (context) => {
    for (const [collection, stored] of Object.entries(documents)) {
      await context.mongoDb.collection(collection).insertMany(stored);
    }
    await run(context);
  });
}

describe('a Prisma 6 schema with ids of several types, optional generated fields and Unsupported fields', () => {
  it(
    'the client reads each id the Prisma 6 client stored, and finds a document by it',
    () =>
      withPrisma6Documents(async ({ db }) => {
        const nowId: Date = documents['NowId']?.[0]?.['_id'];
        expect({
          StringId: await db.StringId.where({ id: 'a' }).all().toArray(),
          IntId: await db.IntId.where({ id: 1 }).all().toArray(),
          SmallId: await db.SmallId.where({ id: 1 }).all().toArray(),
          BigIntId: await db.BigIntId.where({ id: 9007199254740993n }).all().toArray(),
          DateId: await db.DateId.where({ id: new Date('2020-01-02T03:04:05.678Z') })
            .all()
            .toArray(),
          NowId: await db.NowId.where({ id: nowId }).all().toArray(),
          BytesId: await db.BytesId.where({ id: new Uint8Array([97, 98]) })
            .all()
            .toArray(),
          FloatId: await db.FloatId.where({ id: 2 }).all().toArray(),
          BooleanId: await db.BooleanId.where({ id: true }).all().toArray(),
          EnumId: await db.EnumId.where({ id: 'eu' }).all().toArray(),
        }).toEqual({
          StringId: [{ id: 'a', label: 'x' }],
          IntId: [{ id: 1, label: 'x' }],
          SmallId: [{ id: 1, label: 'x' }],
          BigIntId: [{ id: 9007199254740993n, label: 'x' }],
          DateId: [{ id: new Date('2020-01-02T03:04:05.678Z'), label: 'x' }],
          NowId: [{ id: nowId, label: 'x' }],
          BytesId: [{ id: new Uint8Array([97, 98]), label: 'x' }],
          FloatId: [{ id: 2, label: 'whole' }],
          BooleanId: [{ id: true, label: 'x' }],
          EnumId: [{ id: 'eu', label: 'x' }],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'the client creates each id with the BSON type the Prisma 6 client stores',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        await db.StringId.create({ id: 'b', label: 'new' });
        await db.IntId.create({ id: 2, label: 'new' });
        await db.SmallId.create({ id: 2, label: 'new' });
        await db.BigIntId.create({ id: 2n, label: 'new' });
        await db.DateId.create({ id: new Date('2021-01-01T00:00:00.000Z'), label: 'new' });
        await db.NowId.create({ label: 'new' });
        await db.BytesId.create({ id: new Uint8Array([99]), label: 'new' });
        await db.FloatId.create({ id: 3, label: 'new' });
        await db.BooleanId.create({ id: false, label: 'new' });
        await db.EnumId.create({ id: 'US', label: 'new' });

        const bsonTypes = async (label: string, collection: string) =>
          (
            await mongoDb
              .collection(collection)
              .aggregate([{ $match: { label } }, { $project: { _id: 0, id: { $type: '$_id' } } }])
              .toArray()
          )[0];
        for (const collection of [
          'StringId',
          'IntId',
          'SmallId',
          'BigIntId',
          'DateId',
          'NowId',
          'BytesId',
          'FloatId',
          'BooleanId',
          'EnumId',
        ]) {
          const byPrisma6 = await bsonTypes('x', collection);
          expect(byPrisma6, collection).toBeDefined();
          expect(await bsonTypes('new', collection), collection).toEqual(byPrisma6);
        }
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'the client reads Unsupported values, and fills optional generated fields',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        const seenAt: Date = documents['Event']?.[0]?.['seenAt'];
        expect(await db.Event.where({ name: 'written' }).all().toArray()).toEqual([
          {
            id: expect.any(String),
            name: 'written',
            seenAt,
            changedAt: seenAt,
            legacy: Decimal128.fromString('1.5'),
            parts: [Decimal128.fromString('2.5'), 'text'],
            reading: { label: 'r', raw: Decimal128.fromString('3.5') },
          },
        ]);

        await db.Event.create({
          name: 'new',
          legacy: Decimal128.fromString('4.5'),
          parts: [],
          reading: { label: 'n', raw: null },
        });
        await db.Event.create({ name: 'null', seenAt: null, parts: [] });
        const [created, withNull] = await mongoDb
          .collection('Event')
          .find({ parts: [] })
          .sort({ _id: 1 })
          .toArray();
        expect(created).toMatchObject({
          seenAt: expect.any(Date),
          changedAt: expect.any(Date),
          legacy: Decimal128.fromString('4.5'),
        });
        expect(withNull).toMatchObject({ seenAt: null, changedAt: expect.any(Date) });

        await db.Event.where({ name: 'written' }).updateFirst({ name: 'renamed' });
        const [updated] = await mongoDb.collection('Event').find({ name: 'renamed' }).toArray();
        expect(updated).toMatchObject({ seenAt, legacy: Decimal128.fromString('1.5') });
        expect(updated?.['changedAt'].getTime()).toBeGreaterThan(seenAt.getTime());
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'the client reads and creates documents of a model whose ObjectId id is ignored',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        expect(await db.Session.where({ token: 's' }).all().toArray()).toEqual([{ token: 's' }]);

        await db.Session.create({ token: 'new' });
        const types = await mongoDb
          .collection('Session')
          .aggregate([
            { $project: { _id: 0, token: 1, id: { $type: '$_id' } } },
            { $sort: { token: 1 } },
          ])
          .toArray();
        expect(types).toEqual([
          { token: 'new', id: 'objectId' },
          { token: 's', id: 'objectId' },
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'an update by path keeps the BSON type of the Unsupported key beside it',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        await mongoDb
          .collection('Event')
          .updateOne({ name: 'written' }, { $set: { 'reading.raw': Long.fromNumber(5) } });

        await db.Event.where({ name: 'written' }).updateFirst((e) => [
          e('reading.label').set('changed'),
        ]);

        const [stored] = await mongoDb
          .collection('Event')
          .aggregate([
            { $match: { name: 'written' } },
            { $project: { _id: 0, label: '$reading.label', raw: { $type: '$reading.raw' } } },
          ])
          .toArray();
        expect(stored).toEqual({ label: 'changed', raw: 'long' });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'a Long written back with a composite value keeps its BSON type, and the number read does not',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        const events = mongoDb.collection('Event');
        await events.updateOne(
          { name: 'written' },
          { $set: { 'reading.raw': Long.fromNumber(5) } },
        );
        const storedType = async () =>
          (
            await events
              .aggregate([
                { $match: { name: 'written' } },
                { $project: { _id: 0, raw: { $type: '$reading.raw' } } },
              ])
              .toArray()
          )[0];

        await db.Event.where({ name: 'written' }).updateFirst({
          reading: { label: 'r', raw: Long.fromNumber(5) },
        });
        expect(await storedType()).toEqual({ raw: 'long' });

        const read = await db.Event.where({ name: 'written' }).first();
        expect(read?.reading).toEqual({ label: 'r', raw: 5 });
        await db.Event.where({ name: 'written' }).updateFirst({ reading: read?.reading ?? null });
        expect(await storedType()).toEqual({ raw: 'int' });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'an update by path fails inside a null composite value, and stores an incomplete one where it is missing',
    () =>
      withPrisma6Documents(async ({ db, mongoDb }) => {
        const events = mongoDb.collection('Event');
        await events.insertMany([
          { name: 'null reading', parts: [], reading: null },
          { name: 'no reading', parts: [] },
        ]);
        const setLabel = (name: string) =>
          db.Event.where({ name }).updateFirst((e) => [e('reading.label').set('changed')]);

        await expect(setLabel('null reading')).rejects.toThrow(
          /Cannot create field 'label' in element \{reading: null\}/,
        );
        await setLabel('no reading');
        expect(
          await events
            .find({ name: 'no reading' }, { projection: { _id: 0, reading: 1 } })
            .toArray(),
        ).toEqual([{ reading: { label: 'changed' } }]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
