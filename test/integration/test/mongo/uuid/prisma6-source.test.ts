import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { Binary, ObjectId, UUID } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract } from './_prisma6/generated/contract';
import contractJson from './_prisma6/generated/contract.json' with { type: 'json' };

const device = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
const userId = new ObjectId('65f0000000000000000000a1');
const sessionId = new ObjectId('65f0000000000000000000b1');
const id = userId.toHexString();
const refused = { code: 'RUNTIME.DECODE_FAILED', details: { path: 'deviceId', subtype: 4 } };

describe('a Bytes field of a Prisma 6 schema that holds a UUID', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  it('is left out with select in reads and writes, and reached through db.raw', () =>
    withMongoPort<Contract>({ contractJson }, async ({ client, mongoDb }) => {
      const db = mongo({
        contract: contractFromJson<Contract>(contractJson),
        mongoClient: client,
        dbName: mongoDb.databaseName,
      });
      const users = mongoDb.collection('User');
      await users.insertOne({ _id: userId, name: 'Ada', deviceId: device });
      await mongoDb.collection('Session').insertOne({ _id: sessionId, label: 'web', userId });
      const one = db.orm.User.where({ id });
      const withoutDevice = one.select('id', 'name');

      await expect(one.first()).rejects.toMatchObject(refused);
      expect(await withoutDevice.first()).toEqual({ id, name: 'Ada' });

      await expect(one.updateFirst({ name: 'applied' })).rejects.toMatchObject(refused);
      expect((await users.findOne({ _id: userId }))?.['name']).toBe('applied');
      expect(await withoutDevice.updateFirst({ name: 'first' })).toEqual({ id, name: 'first' });
      expect(await withoutDevice.updateAll({ name: 'all' }).toArray()).toEqual([
        { id, name: 'all' },
      ]);
      expect(
        await withoutDevice.upsert({
          create: { name: 'new', deviceId: new Uint8Array(16) },
          update: { name: 'upserted' },
        }),
      ).toEqual({ id, name: 'upserted' });
      expect(await one.updateAndCount({ name: 'counted' })).toBe(1);

      await expect(db.orm.Session.include('user').all()).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
      });
      const [session] = await db.orm.Session.all();
      expect(
        await db.orm.User.where({ id: session?.userId ?? '' })
          .select('id', 'name')
          .first(),
      ).toEqual({ id, name: 'counted' });

      await users.insertOne({ name: 'plain', deviceId: new Binary(device.buffer, 0) });
      const plan = db.raw
        .collection('User')
        .aggregate([{ $match: { deviceId: { $in: [device, device.buffer] } } }])
        .build();
      const found = await (await db.runtime()).query(plan).toArray();
      expect(found.map((row) => row['deviceId'])).toEqual([device, new Binary(device.buffer, 0)]);
      const write = db.raw
        .collection('User')
        .updateOne({ name: 'plain' }, { $set: { deviceId: device } });
      await (await db.runtime()).execute(write.build());
      expect((await users.findOne({ name: 'plain' }))?.['deviceId']).toEqual(device);
      await users.deleteOne({ name: 'plain' });

      await expect(one.deleteAll().toArray()).rejects.toMatchObject(refused);
      expect(await users.countDocuments()).toBe(1);
      expect(await withoutDevice.deleteFirst()).toEqual({ id, name: 'counted' });
      await users.insertMany([{ name: 'all', deviceId: device }]);
      expect(await db.orm.User.where({ name: 'all' }).select('name').deleteAll().toArray()).toEqual(
        [{ name: 'all' }],
      );
      await users.insertMany([{ name: 'count', deviceId: device }]);
      expect(await db.orm.User.where({ name: 'count' }).deleteAndCount()).toBe(1);
    }));
});

describe('a Bytes id of a Prisma 6 schema that holds a UUID', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const idRefused = { code: 'RUNTIME.DECODE_FAILED', details: { path: '_id', subtype: 4 } };
  const bytes = new Uint8Array(device.buffer);

  it('fails on read, naming the id', () =>
    withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
      await mongoDb
        .collection<{ _id: UUID; label: string }>('Device')
        .insertOne({ _id: device, label: 'uuid' });

      await expect(db.Device.where({ label: 'uuid' }).first()).rejects.toMatchObject(idRefused);
      expect(await db.Device.where({ label: 'uuid' }).select('label').first()).toEqual({
        label: 'uuid',
      });
    }));

  it('is not found by a filter, so an upsert inserts a second document', () =>
    withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
      const devices = mongoDb.collection<{ _id: UUID | Binary; label: string }>('Device');
      await devices.insertOne({ _id: device, label: 'uuid' });

      expect(await db.Device.where({ id: bytes }).first()).toBeNull();
      await db.Device.where({ id: bytes }).upsert({
        create: { id: bytes, label: 'inserted' },
        update: { label: 'updated' },
      });
      expect(await devices.find().sort({ label: 1 }).toArray()).toEqual([
        { _id: new Binary(device.buffer, 0), label: 'inserted' },
        { _id: device, label: 'uuid' },
      ]);
    }));

  it('fails in an include, where the key holds the same UUID', () =>
    withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
      await mongoDb
        .collection<{ _id: UUID; label: string }>('Device')
        .insertOne({ _id: device, label: 'uuid' });
      await mongoDb.collection('Reading').insertOne({ value: 1, deviceId: device });

      await expect(
        db.Reading.select('value').include('device').all().toArray(),
      ).rejects.toMatchObject({ details: { collection: 'Device', path: '_id', subtype: 4 } });
      await expect(
        db.Device.select('label').include('readings').all().toArray(),
      ).rejects.toMatchObject({
        details: { collection: 'Reading', path: 'deviceId', subtype: 4 },
      });
    }));
});
