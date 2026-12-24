import { defineContract } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import {
  MongoAndExpr,
  MongoFieldFilter,
  MongoNotExpr,
  MongoOrExpr,
} from '@internal/mongo-query-ast/execution';
import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const contract = defineContract({}, ({ field, model, type, gen }) => {
  const Shape = model('Shape', {
    collection: 'shapes',
    fields: {
      id: field.scalar(type.Int32()).mongo({ field: '_id' }),
      kind: field.scalar(type.String()),
    },
    discriminator: { field: 'kind', variants: { Circle: { value: 'circle' } } },
  });
  const Stamp = model('Stamp', {
    collection: 'stamps',
    fields: {
      id: field.scalar(type.DateTime()).mongo({ field: '_id' }).onCreate(gen.now()),
      kind: field.scalar(type.String()),
      updatedAt: field.scalar(type.DateTime()).onCreate(gen.now()).onUpdate(gen.now()),
    },
    discriminator: { field: 'kind', variants: { PostStamp: { value: 'post' } } },
  });
  return {
    models: {
      Stamp,
      PostStamp: model('PostStamp', {
        collection: 'stamps',
        base: Stamp,
        fields: { town: field.scalar(type.String()) },
      }),
      Counted: model('Counted', {
        collection: 'counted',
        fields: {
          id: field.scalar(type.Int32()).mongo({ field: '_id' }),
          label: field.scalar(type.String()),
        },
      }),
      Dated: model('Dated', {
        collection: 'dated',
        fields: {
          id: field.scalar(type.DateTime()).mongo({ field: '_id' }).onCreate(gen.now()),
          label: field.scalar(type.String()),
          updatedAt: field
            .scalar(type.DateTime())
            .mongo({ field: 'updated_at' })
            .onCreate(gen.now())
            .onUpdate(gen.now()),
        },
      }),
      Moment: model('Moment', {
        collection: 'moments',
        fields: { id: field.scalar(type.DateTime()).mongo({ field: '_id' }).onCreate(gen.now()) },
      }),
      Plain: model('Plain', {
        collection: 'plain',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          label: field.scalar(type.String()),
        },
      }),
      NoId: model('NoId', {
        collection: 'no_id',
        fields: { label: field.scalar(type.String()) },
      }),
      Shape,
      Circle: model('Circle', {
        collection: 'shapes',
        base: Shape,
        fields: { radius: field.scalar(type.Int32()) },
      }),
    },
  };
});

const y2k = new Date('2000-01-01T00:00:00.000Z');
const y3k = new Date('3000-01-01T00:00:00.000Z');

describe('the document id of a MongoDB create', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const dbName = 'document_id_on_create';
  const commands: string[] = [];

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri(), { monitorCommands: true });
    client.on('commandStarted', ({ commandName }) => {
      if (commandName === 'insert' || commandName === 'findAndModify') commands.push(commandName);
    });
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await client.db(dbName).dropDatabase();
    commands.length = 0;
  });

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  const orm = () => mongo({ contract, mongoClient: client, dbName }).orm;
  const stored = (collection: string) => client.db(dbName).collection(collection).find().toArray();

  describe('when the filter of an upsert compares it with null', () => {
    const isNull = MongoFieldFilter.eq('id', null);

    it.each([
      ['an equality', isNull],
      ['a list of one null', MongoFieldFilter.in('id', [null])],
      ['a list of several nulls', MongoFieldFilter.in('id', [null, null])],
      ['an $all of one null', MongoFieldFilter.of('id', '$all', [null])],
      ['an or with one branch', MongoOrExpr.of([isNull])],
      ['an or with two null branches', MongoOrExpr.of([isNull, isNull])],
      ['an and', MongoAndExpr.of([MongoFieldFilter.eq('label', 'a'), isNull])],
    ])('is refused in %s, before anything is sent', async (_form, filter) => {
      const { Dated: dated, Plain: plain } = orm();
      const refusal = { code: 'RUNTIME.ENCODE_FAILED' };

      for (const update of [{}, { label: 'b' }]) {
        const upsert = { create: { label: 'a' }, update };
        await expect(dated.where(filter).upsert(upsert)).rejects.toMatchObject(refusal);
        await expect(plain.where(filter).upsert(upsert)).rejects.toMatchObject(refusal);
      }

      expect(commands).toEqual([]);
    });

    it('is refused beside another id, and when create gives the id', async () => {
      const { Counted: counted } = orm();
      const upsert = { create: { id: 1, label: 'a' }, update: {} };

      for (const filter of [MongoFieldFilter.in('id', [null, 1]), isNull]) {
        await expect(counted.where(filter).upsert(upsert)).rejects.toMatchObject({
          code: 'RUNTIME.ENCODE_FAILED',
        });
      }

      expect(commands).toEqual([]);
    });

    it('is accepted in a negation', async () => {
      const upserted = await orm()
        .Counted.where(new MongoNotExpr(isNull))
        .upsert({ create: { id: 1, label: 'a' }, update: {} });

      expect(upserted).toEqual({ id: 1, label: 'a' });
    });
  });

  describe('when nothing fills it', () => {
    const refusal = (method: string) => ({
      code: 'ORM.FIELD_REQUIRED',
      meta: { method, model: 'Counted', field: 'id' },
    });

    it('is required by every create method, before anything is sent', async () => {
      const { Counted: counted } = orm();

      // @ts-expect-error id is required
      await expect(counted.create({ label: 'x' })).rejects.toMatchObject(refusal('create'));
      await expect(
        // @ts-expect-error id is required
        counted.createAll([{ id: 1, label: 'x' }, { label: 'y' }]).toArray(),
      ).rejects.toMatchObject(refusal('createAll'));
      await expect(
        // @ts-expect-error id is required
        counted.createAndCount([{ id: 1, label: 'x' }, { label: 'y' }]),
      ).rejects.toMatchObject(refusal('createAndCount'));
      await expect(
        // @ts-expect-error id is required
        counted.where({ label: 'x' }).upsert({ create: { label: 'x' }, update: {} }),
      ).rejects.toMatchObject(refusal('upsert'));
      await expect(
        // @ts-expect-error id is required, also when the filter names it
        counted.where({ id: 1 }).upsert({ create: { label: 'x' }, update: {} }),
      ).rejects.toMatchObject(refusal('upsert'));

      expect(commands).toEqual([]);
      expect(await stored('counted')).toEqual([]);
    });

    it('is required on a variant, and the refusal names the variant', async () => {
      const circles = orm().Shape.variant('circle');

      // @ts-expect-error id is required
      await expect(circles.create({ radius: 2 })).rejects.toMatchObject({
        code: 'ORM.FIELD_REQUIRED',
        message:
          'create() on variant "Circle" of model "Shape" has no value for the document id "id"',
        meta: { method: 'create', model: 'Shape', field: 'id', variant: 'circle' },
      });
      expect(await circles.create({ id: 1, radius: 2 })).toEqual({
        id: 1,
        kind: 'circle',
        radius: 2,
      });
    });

    it('is stored as given by an upsert, whether or not the filter names it', async () => {
      const { Counted: counted } = orm();
      const upsert = (id: number) => ({ create: { id, label: 'new' }, update: { label: 'old' } });

      await counted.where({ id: 1 }).upsert(upsert(1));
      await counted.where({ id: 1 }).upsert(upsert(1));
      await counted.where({ label: 'none' }).upsert(upsert(2));

      expect(await stored('counted')).toEqual([
        { _id: 1, label: 'old' },
        { _id: 2, label: 'new' },
      ]);
    });

    it('cannot differ from the id the filter names', async () => {
      await expect(
        orm()
          .Counted.where({ id: 1 })
          .upsert({ create: { id: 2, label: 'x' }, update: {} }),
      ).rejects.toThrow('_id');
      expect(await stored('counted')).toEqual([]);
    });
  });

  describe('when the contract generates it', () => {
    it('is generated by a create and by an upsert whose filter does not name it', async () => {
      const { Dated: dated } = orm();
      const start = Date.now();

      const created = await dated.create({ label: 'created' });
      const upserted = await dated
        .where({ label: 'none' })
        .upsert({ create: { label: 'upserted' }, update: {} });
      const withUpdate = await dated
        .where({ label: 'none' })
        .upsert({ create: { label: 'with update' }, update: { label: 'updated' } });

      expect(withUpdate.label).toBe('with update');
      for (const { id } of [created, upserted, withUpdate]) {
        expect(id.getTime()).toBeGreaterThanOrEqual(start);
      }
    });

    it.each([
      ['an object', { id: y2k }],
      ['an equality expression', MongoFieldFilter.eq('id', y2k)],
      [
        'an equality inside nested ands',
        MongoAndExpr.of([
          MongoFieldFilter.eq('label', 'a'),
          MongoAndExpr.of([MongoFieldFilter.eq('id', y2k)]),
        ]),
      ],
      ['a list of one id', MongoFieldFilter.in('id', [y2k])],
      ['an $all of one id', MongoFieldFilter.of('id', '$all', [y2k])],
      ['an or with one branch', MongoOrExpr.of([MongoFieldFilter.eq('id', y2k)])],
      [
        'one id nested in an and and an or',
        MongoAndExpr.of([
          MongoFieldFilter.eq('label', 'a'),
          MongoOrExpr.of([MongoFieldFilter.in('id', [y2k])]),
        ]),
      ],
    ])('is the one %s in the filter of an upsert names', async (_form, filter) => {
      const upsert = () =>
        orm()
          .Dated.where(filter)
          .upsert({ create: { label: 'a' }, update: (u) => [u.updatedAt.set(y3k)] });

      const inserted = await upsert();
      expect(inserted).toEqual({ id: y2k, label: 'a', updatedAt: expect.any(Date) });
      expect(inserted.updatedAt.getTime()).toBeLessThan(y3k.getTime());
      expect(await upsert()).toEqual({ id: y2k, label: 'a', updatedAt: y3k });
      expect(await stored('dated')).toEqual([{ _id: y2k, label: 'a', updated_at: y3k }]);
    });

    it.each([
      ['an equality', MongoFieldFilter.eq('id', y2k)],
      ['a list of one id', MongoFieldFilter.in('id', [y2k])],
      ['an or with one branch', MongoOrExpr.of([MongoFieldFilter.eq('id', y2k)])],
    ])(
      'is the one %s names when create sets a field that has an update default',
      async (_form, filter) => {
        const upsert = () =>
          orm()
            .Dated.where(filter)
            .upsert({ create: { label: 'a', updatedAt: y3k }, update: { label: 'b' } });

        expect(await upsert()).toEqual({ id: y2k, label: 'a', updatedAt: y3k });
        const updated = await upsert();
        expect(updated).toEqual({ id: y2k, label: 'b', updatedAt: expect.any(Date) });
        expect(updated.updatedAt.getTime()).toBeLessThan(y3k.getTime());
      },
    );

    it.each([
      ['a range', MongoFieldFilter.gt('id', y3k)],
      ['an $elemMatch', MongoFieldFilter.of('id', '$all', [{ $elemMatch: { $gt: 0 } }])],
      ['a list of several ids', MongoFieldFilter.in('id', [y2k, y3k])],
      [
        'a branch of an or',
        MongoOrExpr.of([MongoFieldFilter.eq('id', y2k), MongoFieldFilter.eq('label', 'none')]),
      ],
    ])('is generated when the filter of an upsert has only %s', async (_form, filter) => {
      const start = Date.now();
      const { Dated: dated } = orm();

      const plain = await dated.where(filter).upsert({ create: { label: 'a' }, update: {} });
      const pipeline = await dated
        .where(filter)
        .upsert({ create: { label: 'b', updatedAt: y2k }, update: { label: 'c' } });

      for (const { id } of [plain, pipeline]) {
        expect(id.getTime()).toBeGreaterThanOrEqual(start);
        expect(id.getTime()).toBeLessThan(y3k.getTime());
      }
    });

    it.each([
      ['another field', MongoFieldFilter.eq('label', 'a')],
      ['two ids', MongoFieldFilter.in('id', [y2k, y3k])],
      ['a range of ids', MongoFieldFilter.lte('id', y2k)],
    ])('stays the stored one when an upsert by %s matches', async (_form, filter) => {
      const document = { _id: y2k, label: 'a', updated_at: y2k };
      await client.db(dbName).collection<{ _id: Date }>('dated').insertOne(document);

      const updated = await orm()
        .Dated.where(filter)
        .upsert({ create: { label: 'new' }, update: { label: 'b' } });

      expect(updated).toEqual({ id: y2k, label: 'b', updatedAt: expect.any(Date) });
      expect(await stored('dated')).toEqual([
        { _id: y2k, label: 'b', updated_at: updated.updatedAt },
      ]);
    });

    it('is the only field an upsert stores when create and update are empty', async () => {
      const upsert = () => orm().Moment.where({ id: y2k }).upsert({ create: {}, update: {} });

      expect(await upsert()).toEqual({ id: y2k });
      expect(await upsert()).toEqual({ id: y2k });
      expect(await stored('moments')).toEqual([{ _id: y2k }]);
    });

    it('does not stop an upsert from updating a document that holds only what the filter names', async () => {
      const document = { _id: y2k, label: 'a', updated_at: y2k };
      await client.db(dbName).collection<{ _id: Date }>('dated').insertOne(document);

      const updated = await orm()
        .Dated.where({ id: y2k, label: 'a', updatedAt: y2k })
        .upsert({ create: { label: 'new', updatedAt: y3k }, update: { label: 'b' } });

      expect(updated).toEqual({ id: y2k, label: 'b', updatedAt: expect.any(Date) });
      expect(updated.updatedAt.getTime()).toBeLessThan(y3k.getTime());
    });

    it('is the one the filter names when simultaneous upserts insert it and some are sent again', async () => {
      const days = Array.from({ length: 50 }, (_, day) => new Date(y2k.getTime() + day));
      for (const id of days) {
        const upsert = () =>
          orm()
            .Dated.where({ id })
            .upsert({ create: { label: 'new' }, update: { label: 'old' } });
        await Promise.all([upsert(), upsert(), upsert(), upsert()]);
      }

      expect((await stored('dated')).map(({ _id, label }) => ({ _id, label }))).toEqual(
        days.map((_id) => ({ _id, label: 'old' })),
      );
      expect(commands.length).toBeGreaterThan(days.length * 4);
    });

    it('is the one the filter names on a variant whose create sets a field with an update default', async () => {
      const upsert = () =>
        orm()
          .Stamp.variant('post')
          .where({ id: y2k })
          .upsert({ create: { town: 'a', updatedAt: y3k }, update: { town: 'b' } });

      expect(await upsert()).toEqual({ id: y2k, kind: 'post', town: 'a', updatedAt: y3k });
      const updated = await upsert();
      expect(updated).toEqual({ id: y2k, kind: 'post', town: 'b', updatedAt: expect.any(Date) });
      expect(updated.updatedAt.getTime()).toBeLessThan(y3k.getTime());
    });

    it('is the one create gives when it equals the one the filter names', async () => {
      expect(
        await orm()
          .Dated.where({ id: y2k })
          .upsert({ create: { id: y2k, label: 'a', updatedAt: y3k }, update: { label: 'b' } }),
      ).toEqual({ id: y2k, label: 'a', updatedAt: y3k });
    });
  });

  describe('when MongoDB fills it', () => {
    it('may be left out of every create method', async () => {
      const { Plain: plain, NoId: noId } = orm();

      await plain.create({ label: 'a' });
      await plain.createAll([{ label: 'b' }]);
      await plain.createAndCount([{ label: 'c' }]);
      await plain.where({ label: 'none' }).upsert({ create: { label: 'd' }, update: {} });
      await noId.create({ label: 'e' });

      const documents = [...(await stored('plain')), ...(await stored('no_id'))];
      expect(documents.map(({ _id, label }) => [_id instanceof ObjectId, label])).toEqual([
        [true, 'a'],
        [true, 'b'],
        [true, 'c'],
        [true, 'd'],
        [true, 'e'],
      ]);
    });

    it('is the one the filter of an upsert names', async () => {
      const id = new ObjectId().toHexString();

      expect(
        await orm()
          .Plain.where({ id })
          .upsert({ create: { label: 'a' }, update: {} }),
      ).toEqual({ id, label: 'a' });
    });
  });
});
