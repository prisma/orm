const { PrismaClient } = require('@prisma/client');
const { MongoClient, ObjectId } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const db = c.db('r6');
  const old = new Date('2020-01-01T00:00:00.000Z');
  const show = async (what) => {
    console.log(what);
    for (const name of ['Comment', 'Login']) {
      const [{ _id, ...stored }] = await db.collection(name).find().toArray();
      console.log(`  ${name} ${JSON.stringify(stored)}`);
    }
  };
  const user = await p.user.create({ data: { email: 'old' } });
  await db.collection('Comment').insertOne({ authorId: new ObjectId(user.id), updatedAt: old });
  await db.collection('Login').insertOne({ userEmail: 'old', updatedAt: old });

  await p.user.update({ where: { id: user.id }, data: { email: 'new' } });
  await show('after a key change, with onUpdate Cascade on Login');
  await p.user.delete({ where: { id: user.id } });
  await show('after a delete, with onDelete SetNull on both');
  await p.comment.updateMany({ data: { authorId: null } });
  await show('after an ordinary updateMany of Comment, for comparison');
  await p.$disconnect();
  await c.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
