const { MongoClient } = require('mongodb');
const line = (e) => `ERROR ${e.code} ${e.message.replace(/\s+/g, ' ').slice(-150)}`;
(async () => {
  const c = new MongoClient(process.env.DATABASE_URL);
  const d = c.db('r6');
  for (const v of ['required', 'optional']) {
    const { PrismaClient } = require(`./${v}`);
    const p = new PrismaClient();
    await d.collection('Author').deleteMany({});
    await d.collection('Post').deleteMany({});
    await d.collection('Author').insertMany([{ _id: 1 }, { _id: 2 }]);
    await d.collection('Post').insertMany([{ _id: 1, authorId: 1 }, { _id: 2, authorId: 99 }]);
    const t = async (l, f) => console.log(v, l, await f().then(JSON.stringify, line));
    await t('include, one author gone:', () => p.post.findMany({ include: { author: true } }));
    await t('delete an author with a post:', () => p.author.delete({ where: { id: 1 } }));
    await t('delete an author without one:', () => p.author.delete({ where: { id: 2 } }));
    console.log(v, 'stored posts', JSON.stringify(await d.collection('Post').find().toArray()));
    await p.$disconnect();
  }
  await c.close();
})();
