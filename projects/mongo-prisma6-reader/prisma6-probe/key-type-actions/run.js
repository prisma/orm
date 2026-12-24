const { PrismaClient } = require('@prisma/client');
const { PrismaClient: UnmappedClient } = require('./unmapped-client');
const { MongoClient } = require('mongodb');
const { EJSON } = require('bson');

const attempt = async (label, call) => {
  try {
    console.log(label, JSON.stringify(await call()));
  } catch (error) {
    console.log(label, 'FAILS', error.code ?? '', error.message.trim().split('\n').at(-1));
  }
};

const missing = (list) => ({ $ifNull: [list, []] });
const without = (list, seen) => ({
  $filter: { input: list, cond: { $not: { $in: ['$$this', missing(seen)] } } },
});
const firstPass = [
  {
    $set: {
      tagIDs: { $concatArrays: [missing('$tagIDs'), without('$tag_ids', '$tagIDs')] },
      tag_ids_copied: '$tag_ids',
    },
  },
];
const secondPass = [
  {
    $set: {
      tagIDs: {
        $filter: {
          input: missing('$tagIDs'),
          cond: {
            $or: [
              { $in: ['$$this', '$tag_ids'] },
              { $not: { $in: ['$$this', missing('$tag_ids_copied')] } },
            ],
          },
        },
      },
      tag_ids: without('$tag_ids', '$tag_ids_copied'),
    },
  },
  { $set: { tagIDs: { $concatArrays: [missing('$tagIDs'), without('$tag_ids', '$tagIDs')] } } },
  { $unset: ['tag_ids', 'tag_ids_copied'] },
];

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

  for (const [model, field] of [
    ['cascade', 'Cascade'],
    ['setNull', 'SetNull'],
    ['default', 'Default'],
    ['optional', 'Optional'],
    ['noAct', 'NoAct'],
  ]) {
    console.log(`=== delete a user that a ${field} document refers to with a text key`);
    const user = await p.user.create({ data: {} });
    await p[model].create({ data: { id: 1, user: { connect: { id: user.id } } } });
    await show(field);
    await attempt('  delete', () => p.user.delete({ where: { id: user.id } }));
    await show(field);
    console.log('  user left:', await db.collection('User').countDocuments());
    await db.collection('User').deleteMany({});
  }

  console.log('=== a Bytes key to a Bytes @db.ObjectId id');
  const blob = await p.blob.create({ data: {} });
  await attempt('  connect', () =>
    p.part.create({ data: { id: 1, blob: { connect: { id: blob.id } } } }),
  );
  await show('Blob');
  await show('Part');
  await attempt('  part include blob', () => p.part.findMany({ include: { blob: true } }));
  await attempt('  blob include parts', () => p.blob.findMany({ include: { parts: true } }));
  await attempt('  delete blob', () => p.blob.delete({ where: { id: blob.id } }));

  console.log('=== a mapped id list, repaired in two passes');
  for (const id of [1, 2, 3, 4, 5, 6]) await p.tag.create({ data: { id } });
  await p.post.create({ data: { id: 1, tagIDs: [3, 1], tags: { connect: [{ id: 2 }] } } });
  await show('Post');
  await attempt('  old client disconnects 2, connects 4', () =>
    p.post.update({
      where: { id: 1 },
      data: { tags: { disconnect: [{ id: 2 }], connect: [{ id: 4 }] } },
    }),
  );
  await show('Post');
  await db.collection('Post').updateMany({ tag_ids: { $type: 'array' } }, firstPass);
  console.log('after the first pass');
  await show('Post');
  await attempt('  old client includes', () => p.post.findMany({ include: { tags: true } }));
  await p.post.update({ where: { id: 1 }, data: { tagIDs: { set: [3, 5] } } });
  await p.post.create({ data: { id: 2, tagIDs: [6] } });
  const u = new UnmappedClient();
  await u.post.update({ where: { id: 1 }, data: { tags: { disconnect: [{ id: 3 }] } } });
  console.log(
    'after the old client replaced 1 with 5 in the field and created a post, and the new client disconnected 3',
  );
  await show('Post');
  await db.collection('Post').updateMany({ tag_ids: { $type: 'array' } }, secondPass);
  console.log('after the second pass');
  await show('Post');
  await attempt('  new client includes', () => u.post.findMany({ include: { tags: true } }));

  await p.$disconnect();
  await u.$disconnect();
  await mongo.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
