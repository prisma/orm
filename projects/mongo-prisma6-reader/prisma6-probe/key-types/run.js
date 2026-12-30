const { PrismaClient } = require('@prisma/client');
const { MongoClient } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const d = c.db('r6');
  const t = async (l, f) =>
    console.log(
      l,
      await f().then(
        (x) => JSON.stringify(x),
        (e) => 'ERROR ' + e.code + ' ' + e.message.replace(/\s+/g, ' ').slice(-200),
      ),
    );
  await t('create via connect', async () => {
    const l = await p.level.create({ data: { name: 'one' } });
    await p.game.create({ data: { id: 1, level: { connect: { id: l.id } } } });
    return l;
  });
  console.log(
    'stored',
    JSON.stringify((await d.collection('Game').findOne()).levelId),
    typeof (await d.collection('Game').findOne()).levelId,
  );
  await t('game include level', () => p.game.findMany({ include: { level: true } }));
  await t('level include games', () => p.level.findMany({ include: { games: true } }));
  await t('n', async () => {
    await p.n.create({ data: { id: 1, big: 1n } });
    await p.o.create({ data: { id: 1, nId: 1, mId: 1 } });
    return await p.n.findMany({ include: { o: true, a: true }, omit: { big: true } });
  });
  await d
    .collection('L')
    .insertOne({ _id: { $numberLong: '1' } })
    .catch(() => {});
  await p.$disconnect();
  await c.close();
})();
