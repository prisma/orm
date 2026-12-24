const { writeFileSync } = require('node:fs');
const { PrismaClient } = require('@prisma/client');
const { PrismaClient: IgnoredClient } = require('./ignored-client');
const { PrismaClient: TypesClient } = require('./types-client');
const { MongoClient } = require('mongodb');
const { EJSON } = require('bson');

(async () => {
  const mongo = await new MongoClient(process.env.DATABASE_URL).connect();
  const db = mongo.db('r6');
  const show = async (name) =>
    console.log(name, EJSON.stringify(await db.collection(name).find().toArray()));

  const p = new PrismaClient();
  const [a, b, gone] = await Promise.all(
    ['a', 'b', 'gone'].map((name) => p.tag.create({ data: { name } })),
  );
  const connect = (...tags) => ({ connect: tags.map(({ id }) => ({ id })) });
  await p.post.create({ data: { title: 'two', tags: connect(a, b) } });
  await p.post.create({ data: { title: 'dangling', tags: connect(gone, b) } });
  await p.post.create({ data: { title: 'empty', tagIDs: [] } });
  await p.post.create({ data: { title: 'no key' } });
  await p.tag.delete({ where: { id: gone.id } });
  for (const id of ['ann', 'bob', 'cat']) await p.person.create({ data: { id } });
  await p.person.update({
    where: { id: 'ann' },
    data: { following: { connect: [{ id: 'bob' }, { id: 'cat' }] } },
  });
  await p.person.update({
    where: { id: 'bob' },
    data: { following: { connect: [{ id: 'ann' }] } },
  });
  const level = await p.level.create({ data: { name: 'one' } });
  await p.game.create({ data: { id: 1, level: { connect: { id: level.id } } } });
  await p.game.create({ data: { id: 2 } });

  const documents = {};
  for (const name of ['Post', 'Tag', 'Person', 'Level', 'Game']) {
    await show(name);
    documents[name] = await db.collection(name).find().toArray();
  }
  writeFileSync(
    '/out/documents.json',
    `${EJSON.stringify(documents, undefined, 2, { relaxed: false })}\n`,
  );
  console.log(
    'Post include tags',
    JSON.stringify(
      (await p.post.findMany({ include: { tags: true } })).map((x) => [
        x.title,
        x.tags.map((t) => t.name),
      ]),
    ),
  );
  console.log(
    'Tag include posts',
    JSON.stringify(
      (await p.tag.findMany({ include: { posts: true } })).map((x) => [
        x.name,
        x.posts.map((t) => t.title),
      ]),
    ),
  );
  console.log(
    'Person',
    JSON.stringify(
      (await p.person.findMany({ include: { following: true, followers: true } })).map((x) => [
        x.id,
        x.following.map((t) => t.id),
        x.followers.map((t) => t.id),
      ]),
    ),
  );

  const i = new IgnoredClient();
  await i.shop.create({ data: { id: 1 } });
  const attempt = async (label, call) => {
    try {
      console.log(label, JSON.stringify(await call()));
    } catch (error) {
      console.log(label, 'FAILS', error.message.trim().split('\n').at(-1));
    }
  };
  await attempt('connect through Item.shops while Shop.items is @ignore', () =>
    i.item.create({ data: { id: 10, shops: { connect: [{ id: 1 }] } } }),
  );
  await show('Shop');
  await show('Item');
  await i.room.create({ data: { id: 1, deskIDs: [7] } });
  await i.desk.create({ data: { id: 5, rooms: { connect: [{ id: 1 }] } } });
  await i.room.update({ where: { id: 1 }, data: { deskIDs: { push: 8 } } });
  console.log('Room.deskIDs is @map("desk_ids")');
  await show('Room');
  console.log('read back', JSON.stringify(await i.room.findMany({ include: { desks: true } })));

  const t = new TypesClient();
  console.log('text ids in a list, ObjectId id');
  await t.textPost.create({ data: { id: 1 } });
  await attempt('connect', () => t.textTag.create({ data: { posts: { connect: [{ id: 1 }] } } }));
  await show('TextPost');
  await show('TextTag');
  await attempt('from the text list', () => t.textPost.findMany({ include: { tags: true } }));
  await attempt('from the other side', () => t.textTag.findMany({ include: { posts: true } }));
  console.log('Int ids in a list, text id');
  await t.numberPost.create({ data: { id: '1' } });
  await attempt('connect', () =>
    t.numberTag.create({ data: { id: '2', posts: { connect: [{ id: '1' }] } } }),
  );
  await show('NumberPost');
  await show('NumberTag');
  await attempt('from the Int list', () => t.numberPost.findMany({ include: { tags: true } }));
  await attempt('from the other side', () => t.numberTag.findMany({ include: { posts: true } }));
  console.log('a single relation field over a list');
  await t.singleTag.create({ data: { id: 'a' } });
  await attempt('connect', () =>
    t.singlePost.create({ data: { id: 'p', tag: { connect: { id: 'a' } } } }),
  );
  await attempt('write the list', () => t.singlePost.create({ data: { id: 'q', tagIDs: ['a'] } }));
  await show('SinglePost');
  await attempt('include tag', () => t.singlePost.findMany({ include: { tag: true } }));
  await attempt('include posts', () => t.singleTag.findMany({ include: { posts: true } }));
  await t.$disconnect();

  await db
    .collection('l')
    .insertMany([
      { _id: 'text', k: 'x' },
      { _id: 'missing' },
      { _id: 'null', k: null },
      { _id: 'list', k: ['x', 'y'] },
    ]);
  const lookup = async (local) =>
    (
      await db
        .collection('l')
        .aggregate([
          { $match: { _id: local } },
          { $lookup: { from: 'l', localField: 'k', foreignField: 'k', as: 'm' } },
        ])
        .toArray()
    )[0].m.map((d) => d._id);
  for (const id of ['text', 'missing', 'null', 'list'])
    console.log('$lookup k to k from', id, JSON.stringify(await lookup(id)));

  await p.$disconnect();
  await i.$disconnect();
  await mongo.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
