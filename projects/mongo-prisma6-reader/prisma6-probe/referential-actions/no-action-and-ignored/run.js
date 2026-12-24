const { PrismaClient } = require('@prisma/client');
const { MongoClient, ObjectId } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const db = c.db('r6');
  let n = 0;
  const user = () => {
    n++;
    return p.u.create({ data: { nick: `n${n}`, code: `c${n}` } });
  };
  const attempt = async (what, child, run) => {
    let r = 'succeeds';
    try {
      await run();
    } catch (e) {
      r = `FAILS ${e.code ?? e.name}`;
    }
    console.log(
      `${what}: ${r}; left: ${JSON.stringify((await db.collection(child).find().toArray()).map(({ _id, ...x }) => x))}`,
    );
    await db.collection(child).deleteMany({});
  };
  for (const op of ['delete', 'deleteMany'])
    for (const child of [
      'OptNoActionDelete',
      'OptNoActionBoth',
      'ReqNoActionBoth',
      'OneReqNoAction',
      'OneOptNoAction',
      'IgnFieldCascade',
      'IgnFieldOptDefault',
      'IgnModelCascade',
      'IgnModelOptDefault',
    ]) {
      const u = await user();
      await db.collection(child).insertOne({ k: new ObjectId(u.id) });
      await attempt(`${op} U with ${child}`, child, () => p.u[op]({ where: { id: u.id } }));
    }
  for (const [child, key] of [
    ['OptUpdNoAction', 'nick'],
    ['ReqUpdNoAction', 'code'],
  ]) {
    const u = await user();
    await db.collection(child).insertOne({ k: u[key] });
    await attempt(`change U.${key} with ${child}`, child, () =>
      p.u.update({ where: { id: u.id }, data: { [key]: `new${n}` } }),
    );
  }
  for (const [model, child] of [
    ['selfNoAction', 'SelfNoAction'],
    ['selfRestrict', 'SelfRestrict'],
  ]) {
    const parent = await p[model].create({ data: {} });
    await db.collection(child).insertOne({ k: new ObjectId(parent.id) });
    await attempt(`delete the parent of ${child}`, child, () =>
      p[model].delete({ where: { id: parent.id } }),
    );
  }
  for (const child of ['MixedKey', 'AllOptKey']) {
    const pair = await p.pair.create({ data: { a: child, b: 'b' } });
    await db.collection(child).insertOne({ a: child, b: 'b' });
    await attempt(`delete Pair with ${child}`, child, () =>
      p.pair.delete({ where: { id: pair.id } }),
    );
  }
  const children = ['TopCascade', 'TopSetNull', 'TopRestrict', 'DeepRestrict'];
  for (const blocker of ['TopRestrict', 'DeepRestrict', 'nothing']) {
    const top = await p.top.create({ data: {} });
    const k = new ObjectId(top.id);
    const { insertedId } = await db.collection('TopCascade').insertOne({ k });
    await db.collection('TopSetNull').insertOne({ k });
    if (blocker === 'TopRestrict') await db.collection(blocker).insertOne({ k });
    if (blocker === 'DeepRestrict') await db.collection(blocker).insertOne({ k: insertedId });
    let result = 'succeeds';
    try {
      await p.top.delete({ where: { id: top.id } });
    } catch (e) {
      result = `FAILS ${e.code ?? e.name}`;
    }
    const left = [];
    for (const name of ['Top', ...children]) {
      const documents = await db.collection(name).find().toArray();
      left.push(
        `${name} ${documents.length}${documents.some((d) => d.k === null) ? ' (key null)' : ''}`,
      );
      await db.collection(name).deleteMany({});
    }
    console.log(
      `delete Top with a Cascade, a SetNull and blocked by ${blocker}: ${result}; left: ${left.join(', ')}`,
    );
  }
  await p.$disconnect();
  await c.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
