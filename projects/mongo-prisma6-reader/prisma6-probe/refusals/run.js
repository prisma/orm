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
  await attempt('create with a composite id, keys reversed', () =>
    p.compositeId.create({ data: { id: { number: 2, tenant: 't' }, label: 'reversed' } }),
  );
  console.log(
    'CompositeId, both',
    EJSON.stringify(await db.collection('CompositeId').find().toArray()),
  );
  await attempt('read a composite id', () => p.compositeId.findMany());
  await attempt('find by a composite id, keys as stored', () =>
    p.compositeId.findUnique({ where: { id: { tenant: 't', number: 1 } } }),
  );
  await attempt('find by a composite id, keys reversed', () =>
    p.compositeId.findUnique({ where: { id: { number: 1, tenant: 't' } } }),
  );
  await attempt('findFirst by equals, keys as stored', () =>
    p.compositeId.findFirst({ where: { id: { equals: { tenant: 't', number: 1 } } } }),
  );
  await attempt('findFirst by equals, keys reversed', () =>
    p.compositeId.findFirst({ where: { id: { equals: { number: 1, tenant: 't' } } } }),
  );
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
  await attempt('create with an ignored id', () => p.session.create({ data: { token: 's' } }));
  await show('Session');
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
  await p.$disconnect();
  await c.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
