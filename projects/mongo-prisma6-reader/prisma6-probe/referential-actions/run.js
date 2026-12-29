const { PrismaClient } = require('@prisma/client');
const { MongoClient, ObjectId } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const db = c.db('r6');
  let n = 0;
  const user = () => {
    n++;
    return p.u.create({ data: { email: `e${n}`, slug: `s${n}`, nick: `n${n}`, code: `c${n}` } });
  };
  const show = async (child) =>
    JSON.stringify((await db.collection(child).find().toArray()).map(({ _id, ...r }) => r));
  const attempt = async (what, child, run) => {
    let r = 'succeeds';
    try {
      await run();
    } catch (e) {
      r = `FAILS ${e.code ?? e.name}: ${e.message.split('\n').at(-1)}`;
    }
    console.log(`${what}\n  ${r}; children after: ${await show(child)}`);
    await db.collection(child).deleteMany({});
  };
  for (const child of [
    'ReqDefault',
    'OptDefault',
    'ReqCascade',
    'OptSetNull',
    'ReqNoAction',
    'OptOverReq',
    'OptRestrict',
    'IgnoredField',
    'IgnoredModel',
  ]) {
    const u = await user();
    await db.collection(child).insertOne({ uId: new ObjectId(u.id) });
    await attempt(`delete U with a ${child}`, child, () => p.u.delete({ where: { id: u.id } }));
  }
  for (const [child, key] of [
    ['ByEmail', 'email'],
    ['BySlugRestrict', 'slug'],
    ['ByNickSetNull', 'nick'],
    ['ByCodeNoAction', 'code'],
  ]) {
    const u = await user();
    const f = `u${key[0].toUpperCase()}${key.slice(1)}`;
    await db.collection(child).insertOne({ [f]: u[key] });
    await attempt(`change U.${key} with a ${child}`, child, () =>
      p.u.update({ where: { id: u.id }, data: { [key]: `new${n}` } }),
    );
  }
  const u = await user();
  await attempt('change U.id', 'ReqDefault', () =>
    p.u.update({ where: { id: u.id }, data: { id: String(new ObjectId()) } }),
  );
  const v = await user();
  await db.collection('ReqDefault').insertOne({ uId: new ObjectId(v.id) });
  await attempt('deleteMany U with a ReqDefault', 'ReqDefault', () =>
    p.u.deleteMany({ where: { id: v.id } }),
  );
  await p.$disconnect();
  await c.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
