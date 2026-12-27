const { PrismaClient } = require('@prisma/client');
const { MongoClient } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const u = c.db('r6').collection('U');
  await p.u.create({ data: { id: 1, s: {} } });
  await p.u.createMany({ data: [{ id: 2 }] });
  await p.u.upsert({ where: { id: 3 }, create: { id: 3 }, update: {} });
  await p.p.create({ data: { id: 1, us: { create: [{ id: 4 }] } } });
  await p.p.update({
    where: { id: 1 },
    data: { us: { connectOrCreate: { where: { id: 5 }, create: { id: 5 } } } },
  });
  await p.p.update({ where: { id: 1 }, data: { us: { createMany: { data: [{ id: 6 }] } } } });
  for (const d of await u.find().sort({ _id: 1 }).toArray()) console.log(JSON.stringify(d));
  await p.$disconnect();
  await c.close();
})().catch((e) => {
  console.log(e.message);
  process.exit(1);
});
