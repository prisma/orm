const { PrismaClient } = require('@prisma/client');
const { MongoClient } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const d = c.db('r6');
  await d.collection('User').insertOne({ _id: 1, nul: null, at: new Date(0), set: { size: 1 } });
  for (const n of ['Uid', 'At', 'Req']) await d.collection(n).insertOne({ _id: 1 });
  const t = async (l, f) =>
    console.log(
      l,
      await f().then(
        (x) => JSON.stringify(x),
        (e) => 'ERROR ' + e.code + ' ' + e.message.replace(/\s+/g, ' ').slice(-170),
      ),
    );
  for (const f of [
    'active',
    'count',
    'name',
    'role',
    'role2',
    'opt',
    'nul',
    'tags',
    'plain',
    'set',
  ])
    await t('read ' + f, () => p.user.findMany({ select: { [f]: true } }));
  await t('select active', () => p.user.findMany({ select: { active: true } }));
  await t('where active=false', () =>
    p.user.findMany({ where: { active: false }, select: { id: true } }),
  );
  await t('where active=true', () =>
    p.user.findMany({ where: { active: true }, select: { id: true } }),
  );
  await t('where not active=true', () =>
    p.user.findMany({ where: { active: { not: true } }, select: { id: true } }),
  );
  await t('where tags has a', () =>
    p.user.findMany({ where: { tags: { has: 'a' } }, select: { id: true } }),
  );
  await t('groupBy active', () => p.user.groupBy({ by: ['active'], _count: true }));
  await t('uuid default', () => p.uid.findMany());
  await t('now default', () => p.at.findMany());
  await t('no default', () => p.req.findMany());
  console.log('stored after reads', JSON.stringify(await d.collection('User').findOne()));
  await p.$disconnect();
  await c.close();
})();
