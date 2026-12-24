const { PrismaClient } = require('@prisma/client');
const { MongoClient } = require('mongodb');
const { EJSON } = require('bson');

const attempt = async (label, call) => {
  try {
    console.log(label, JSON.stringify(await call()));
  } catch (error) {
    console.log(label, 'FAILS', error.code ?? '', error.message.trim().split('\n').at(-1));
  }
};

(async () => {
  const mongo = await new MongoClient(process.env.DATABASE_URL).connect();
  const db = mongo.db('r6');
  const show = async (name) =>
    console.log(
      ' ',
      name,
      EJSON.stringify(await db.collection(name).find().sort({ _id: 1 }).toArray()),
    );
  const p = new PrismaClient();
  await p.$connect();

  console.log('=== an ObjectId key to a String id');
  const hex = '0123456789abcdef01234567';
  await p.textOwner.create({ data: { id: hex } });
  await p.textOwner.create({ data: { id: 'not hexadecimal' } });
  await attempt('  connect', () =>
    p.textThing.create({ data: { id: 1, owner: { connect: { id: hex } } } }),
  );
  await attempt('  connect to an id that is no ObjectId', () =>
    p.textThing.create({ data: { id: 2, owner: { connect: { id: 'not hexadecimal' } } } }),
  );
  await show('TextOwner');
  await show('TextThing');
  await attempt('  thing include owner', () => p.textThing.findMany({ include: { owner: true } }));
  await attempt('  one owner include things', () =>
    p.textOwner.findMany({ where: { id: hex }, include: { things: true } }),
  );
  await attempt('  all owners include things', () =>
    p.textOwner.findMany({ include: { things: true } }),
  );

  console.log('=== a Bytes @db.ObjectId key to a Bytes id');
  const bytes = Buffer.from(hex, 'hex');
  await p.bytesOwner.create({ data: { id: bytes } });
  await attempt('  connect', () =>
    p.bytesThing.create({ data: { id: 1, owner: { connect: { id: bytes } } } }),
  );
  await show('BytesOwner');
  await show('BytesThing');
  await attempt('  thing include owner', () => p.bytesThing.findMany({ include: { owner: true } }));
  await attempt('  owner include things', () =>
    p.bytesOwner.findMany({ include: { things: true } }),
  );

  console.log('=== a to-one relation whose other side is @ignore');
  await p.room.create({ data: { id: 1 } });
  await attempt('  connect', () =>
    p.desk.create({ data: { id: 1, room: { connect: { id: 1 } } } }),
  );
  await attempt('  write the key', () => p.desk.create({ data: { id: 2, roomId: 1 } }));
  await show('Desk');
  await attempt('  include', () => p.desk.findMany({ include: { room: true } }));

  console.log('=== a text key that is no ObjectId, among others');
  const level = await p.level.create({ data: { name: 'one' } });
  await p.game.create({ data: { id: 1, levelId: level.id } });
  await attempt('  write the key', () => p.game.create({ data: { id: 2, levelId: 'nonsense' } }));
  await p.game.create({ data: { id: 3 } });
  await show('Game');
  await attempt('  include of the list', () => p.game.findMany({ include: { level: true } }));
  await attempt('  include of the good one', () =>
    p.game.findMany({ where: { id: 1 }, include: { level: true } }),
  );
  await attempt('  level include games', () => p.level.findMany({ include: { games: true } }));

  console.log('=== a mapped id list whose other side is @ignore');
  await p.tag.create({ data: { id: 7 } });
  await attempt('  connect', () =>
    p.post.create({ data: { id: 1, tags: { connect: [{ id: 7 }] } } }),
  );
  await attempt('  write the list', () => p.post.create({ data: { id: 2, tagIDs: [7] } }));
  await show('Post');
  await attempt('  include', () => p.post.findMany({ include: { tags: true } }));
  await attempt('  read the list', () => p.post.findMany());

  await p.$disconnect();
  await mongo.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
