const { PrismaClient } = require('@prisma/client');
const { MongoClient, Double, Long, Int32, ObjectId, Timestamp, Decimal128, Binary, UUID } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const d = c.db('r6');
  const show = (x) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
  const attempt = (f) =>
    f().then(show, (e) => `ERROR ${e.code} ${e.message.replace(/\s+/g, ' ').slice(-170)}`);
  const cases = [
    ['s', 'int', new Int32(5)], ['s', 'bool', true], ['s', 'objectId', new ObjectId()], ['s', 'date', new Date(0)], ['s', 'null', null],
    ['so', 'int', new Int32(5)],
    ['i', 'double 5.0', new Double(5)], ['i', 'double 5.5', new Double(5.5)], ['i', 'int', new Int32(5)], ['i', 'long 2^40', Long.fromNumber(2 ** 40)], ['i', 'string', '5'], ['i', 'null', null],
    ['f', 'int', new Int32(5)], ['f', 'long', Long.fromNumber(5)], ['f', 'decimal', Decimal128.fromString('5.5')], ['f', 'string', '5'],
    ['b', 'int 1', new Int32(1)], ['b', 'string', 'true'],
    ['big', 'int', new Int32(5)], ['big', 'double 5.0', new Double(5)], ['big', 'double 5.5', new Double(5.5)], ['big', 'string', '5'],
    ['dt', 'string', '2024-01-01T00:00:00.000Z'], ['dt', 'long', Long.fromNumber(1700000000000)], ['dt', 'timestamp', new Timestamp({ t: 1700000000, i: 1 })],
    ['oid', 'hex string', '64aa64aa64aa64aa64aa64aa'], ['oid', 'other string', 'x'],
    ['bytes', 'uuid', new UUID('6b29fc40-ca47-1067-b31d-00dd010662da')], ['bytes', 'string', 'x'],
    ['role', 'not a member', 'OWNER'], ['role', 'int', new Int32(1)],
    ['json', 'date', new Date(0)], ['json', 'missing', undefined],
    ['def', 'null', null],
    ['tags', 'null', null], ['tags', 'one string', 'a'], ['tags', '[1]', [new Int32(1)]], ['tags', "['a', null]", ['a', null]],
    ['point', 'missing', undefined], ['point', 'null', null], ['point', 'string', 'x'], ['point', 'without its list', { x: 1 }], ['point', 'without its int', { s: [] }], ['point', 'array', [{ x: 1, s: [] }]],
    ['pointo', 'string', 'x'],
    ['points', 'null', null], ['points', 'one document', { x: 1, s: [] }], ['points', '[null]', [null]],
  ];
  for (const [field, label, value] of cases) {
    await d.collection('T').deleteMany({});
    await d.collection('T').insertOne(value === undefined ? { _id: 1 } : { _id: 1, [field]: value });
    const scalar = !['point', 'pointo', 'points'].includes(field);
    console.log(`${field} <- ${label}:`, await attempt(() => p.t.findMany({ select: { [field]: true } })), scalar ? '' : '');
  }
  await d.collection('Author').insertOne({ _id: 1 });
  await d.collection('Post').insertMany([{ _id: 1, authorId: 1 }, { _id: 2, authorId: 99 }]);
  console.log('include author, one is gone:', await attempt(() => p.post.findMany({ include: { author: true } })));
  console.log('posts without include:', await attempt(() => p.post.findMany()));
  await p.$disconnect();
  await c.close();
})();
