const { PrismaClient } = require('@prisma/client');
const { Decimal128, EJSON, MongoClient } = require('mongodb').BSON
  ? { ...require('mongodb').BSON, MongoClient: require('mongodb').MongoClient }
  : require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const db = c.db('r6');
  const show = async (name) =>
    console.log(
      name,
      EJSON.stringify(await db.collection(name).find({}, { promoteValues: false }).toArray(), {
        relaxed: false,
      }),
    );
  const attempt = async (what, run) => {
    try {
      console.log(what, await run());
    } catch (error) {
      console.log(what, 'FAILS', error.code ?? '', error.message.split('\n').at(-1));
    }
  };
  await p.stringId.create({ data: { id: 'a', label: 'x' } });
  await p.intId.create({ data: { id: 1, label: 'x' } });
  await p.smallId.create({ data: { id: 1, label: 'x' } });
  await p.bigIntId.create({ data: { id: 9007199254740993n, label: 'x' } });
  await p.dateId.create({ data: { id: new Date('2020-01-02T03:04:05.678Z'), label: 'x' } });
  await p.nowId.create({ data: { label: 'x' } });
  await p.bytesId.create({ data: { id: Buffer.from('ab'), label: 'x' } });
  await p.floatId.create({ data: { id: 1.5, label: 'x' } });
  await p.floatId.create({ data: { id: 2, label: 'whole' } });
  await p.booleanId.create({ data: { id: true, label: 'x' } });
  await p.enumId.create({ data: { id: 'EU', label: 'x' } });
  for (const name of [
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
  ])
    await show(name);

  await attempt('create with a composite id', () =>
    p.compositeId.create({ data: { id: { tenant: 't', number: 1 }, label: 'x' } }),
  );
  await show('CompositeId');
  await attempt('read a composite id', () => p.compositeId.findMany());
  await attempt('update by a composite id', () =>
    p.compositeId.updateMany({ where: { id: { is: { number: 1 } } }, data: { label: 'y' } }),
  );
  await attempt('create with an @updatedAt id', () => p.updatedId.create({ data: { label: 'x' } }));
  await show('UpdatedId');
  await attempt('update with an @updatedAt id', () =>
    p.updatedId.updateMany({ data: { label: 'y' } }),
  );
  await show('UpdatedId');
  await attempt('create with a one-field @@id', () =>
    p.blockId.create({ data: { code: 'a', label: 'x' } }),
  );
  await attempt('find by a one-field @@id', () => p.blockId.findUnique({ where: { code: 'a' } }));
  await show('BlockId');
  await attempt('create with a one-field @@id that is auto()', () =>
    p.blockObjectId.create({ data: { label: 'x' } }),
  );
  await show('BlockObjectId');
  await attempt('create with an ignored id', () => p.session.create({ data: { token: 's' } }));
  await db.collection('Session').insertOne({ token: 's' });
  await show('Session');
  await attempt('read a model with an ignored id', () => p.session.findMany());
  await attempt('update a model with an ignored id', () =>
    p.session.updateMany({ where: { token: 's' }, data: { token: 's' } }),
  );
  await attempt('create with an ignored Int id', () =>
    p.ignoredInt.create({ data: { token: 's' } }),
  );
  await p.place.create({ data: { key: { number: 1, tenant: 't' } } });
  console.log('Place', EJSON.stringify(await db.collection('Place').find().toArray()));
  await attempt('filter by a composite value, keys in schema order', () =>
    p.place.findMany({ where: { key: { equals: { tenant: 't', number: 1 } } } }),
  );
  await attempt('filter by a composite value, keys reversed', () =>
    p.place.findMany({ where: { key: { equals: { number: 1, tenant: 't' } } } }),
  );
  console.log('Session indexes', JSON.stringify(await db.collection('Session').indexes()));
  console.log('Indexed', JSON.stringify(await db.collection('Indexed').indexes()));

  const event = await p.event.create({ data: { name: 'written', reading: { label: 'r' } } });
  await p.event.create({ data: { name: 'null', seenAt: null } });
  await db.collection('Event').updateOne(
    { name: 'written' },
    {
      $set: {
        legacy: Decimal128.fromString('1.5'),
        parts: [Decimal128.fromString('2.5'), 'text'],
        'reading.raw': Decimal128.fromString('3.5'),
      },
    },
  );
  await show('Event');
  await attempt('update a composite with an Unsupported key', () =>
    p.event.update({ where: { id: event.id }, data: { reading: { update: { label: 's' } } } }),
  );
  await show('Event');
  await attempt('set a composite with an Unsupported key', () =>
    p.event.update({ where: { id: event.id }, data: { reading: { label: 't' } } }),
  );
  await show('Event');

  await p.stamp.create({ data: { at: new Date('2020-01-02T03:04:05.678Z') } });
  await show('Stamp');
  await db
    .collection('PlainStamp')
    .insertMany(await db.collection('Stamp').find({}, { promoteValues: false }).toArray());
  await attempt('a stored timestamp read as a plain DateTime', () => p.plainStamp.findMany());
  await db.collection('Stamp').insertOne({ at: new Date('2021-01-02T03:04:05.678Z') });
  await attempt('a stored date read as @db.Timestamp', () => p.stamp.findMany());
  await attempt('a filter on @db.Timestamp, with a date stored too', () =>
    p.stamp.findMany({ where: { at: { gt: new Date('2019-01-01T00:00:00Z') } } }),
  );
  await db
    .collection('Stamp')
    .updateMany({ at: { $type: 'timestamp' } }, [{ $set: { at: { $toDate: '$at' } } }]);
  await show('Stamp');

  const backfill = db.collection('Backfill');
  await backfill.insertMany([
    { name: 'none', positions: [] },
    { name: 'one', position: { lat: 1 }, positions: [{ lat: 1 }, { lat: 2, source: 'map' }] },
  ]);
  const findActive = () =>
    p.backfill.findMany({ where: { active: true }, select: { name: true, active: true } });
  await attempt('read before the backfill', () => p.backfill.findMany());
  await attempt('filter on the default before the backfill', findActive);
  await backfill.updateMany({ active: null }, { $set: { active: true } });
  await backfill.updateMany(
    { position: { $type: 'object' }, 'position.source': null },
    { $set: { 'position.source': 'gps' } },
  );
  await backfill.updateMany(
    { positions: { $elemMatch: { source: null } } },
    { $set: { 'positions.$[value].source': 'gps' } },
    { arrayFilters: [{ 'value.source': null }] },
  );
  await attempt('filter on the default after the backfill', findActive);
  await show('Backfill');
  await p.$disconnect();
  await c.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
