// Reads 10,000 documents of ten fields, 25 times each, in turn. After a build in both: node projects/mongo-document-reads/read-cost/run.mjs <checkout before> <checkout after>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const roots = process.argv.slice(2);
const names = { [roots[0]]: 'before', [roots[1]]: 'after' };
const facade = (r) => `${r}/packages/3-targets/mongo/9-facade`;
const req = createRequire(`${facade(process.cwd())}/package.json`);
const { MongoMemoryReplSet } = await import(
  pathToFileURL(req.resolve('mongodb-memory-server')).href
);
const { MongoClient, ObjectId, Int32, Double, Long } = await import(
  pathToFileURL(req.resolve('mongodb')).href
);
const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
const client = await new MongoClient(rs.getUri()).connect();
const docs = Array.from({ length: 10000 }, (_, i) => ({
  _id: new ObjectId(),
  name: `n${i}`,
  email: `e${i}@x.y`,
  age: new Int32(i % 90),
  score: new Double(i / 3),
  total: Long.fromNumber(i),
  active: i % 2 === 0,
  at: new Date(i * 1000),
  tags: ['a', 'b', 'c'],
  home: { city: 'Paris', zip: '75001' },
}));
await client.db('bench').collection('users').insertMany(docs);
const runs = [];
for (const root of roots) {
  const load = (f) => import(pathToFileURL(`${facade(root)}/dist/${f}.mjs`).href);
  const { defineContract, field, model, type, valueObject } = await load('contract-builder');
  const { default: mongo } = await load('runtime');
  const Address = valueObject('Address', {
    fields: { city: field.scalar(type.String()), zip: field.scalar(type.String()) },
  });
  const contract = defineContract({
    valueObjects: { Address },
    models: {
      User: model('User', {
        collection: 'users',
        fields: {
          _id: field.scalar(type.ObjectId()),
          name: field.scalar(type.String()),
          email: field.scalar(type.String()),
          age: field.scalar(type.Int()),
          score: field.scalar(type.Float()),
          total: field.scalar(type.BigInt()),
          active: field.scalar(type.Boolean()),
          at: field.scalar(type.DateTime()),
          tags: field.scalar(type.String()).many(),
          home: field.valueObject(Address),
        },
      }),
    },
  });
  const db = mongo({ contract, mongoClient: client, dbName: 'bench' });
  runs.push({ root, times: [], read: async () => (await db.orm.users.all()).length });
}
runs.push({
  root: 'driver only',
  times: [],
  read: async () => (await client.db('bench').collection('users').aggregate([]).toArray()).length,
});
for (let i = 0; i < 30; i++)
  for (const run of runs) {
    const t = performance.now();
    assert.equal(await run.read(), 10000);
    if (i >= 5) run.times.push(performance.now() - t);
  }
for (const { root, times } of runs) {
  times.sort((a, b) => a - b);
  console.log(
    names[root] ?? root,
    'median',
    times[12].toFixed(1),
    'ms, min',
    times[0].toFixed(1),
    'ms',
  );
}
await client.close();
await rs.stop();
