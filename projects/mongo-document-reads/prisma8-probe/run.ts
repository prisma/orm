import { inspect } from 'node:util';
import mongo from '@prisma/orm-mongo/runtime';
import { Double, Int32, Long, MongoClient, ObjectId } from 'mongodb';
import contract from './contract.ts';

const url = 'mongodb://127.0.0.1:27017/reads?directConnection=true';
const c = new MongoClient(url);
const d = c.db('reads');
interface Rows {
  select(field: string): Rows;
  include(relation: string): Rows;
  all(): { toArray(): Promise<unknown> };
}
const db: { readonly orm: Readonly<Record<'T' | 'Post', Rows>>; close(): Promise<void> } = mongo({
  contract,
  url,
});
const show = (x: unknown) => inspect(x, { depth: 6, breakLength: Number.POSITIVE_INFINITY });
const attempt = (f: () => Promise<unknown>) =>
  f().then(show, (e) => `ERROR ${e.code} ${String(e.message).slice(0, 260)}`);
const cases: [string, string, unknown][] = [
  ['s', 'missing', undefined],
  ['s', 'null', null],
  ['s', 'int', new Int32(5)],
  ['s', 'objectId', new ObjectId()],
  ['i', 'string', '5'],
  ['i', 'double 5.5', new Double(5.5)],
  ['i', 'double 5.0', new Double(5)],
  ['i', 'long 2^40', Long.fromNumber(2 ** 40)],
  ['f', 'int', new Int32(5)],
  ['f', 'string', '5'],
  ['f', 'text', 'abc'],
  ['f', 'date', new Date(5)],
  ['b', 'int 1', new Int32(1)],
  ['big', 'int', new Int32(5)],
  ['big', 'string', '5'],
  ['dt', 'string', '2024-01-01T00:00:00.000Z'],
  ['oid', 'string', '64aa64aa64aa64aa64aa64aa'],
  ['tags', 'missing', undefined],
  ['tags', 'null', null],
  ['tags', 'one string', 'a'],
  ['tags', '[1]', [new Int32(1)]],
  ['tags', "['a', null]", ['a', null]],
  ['point', 'missing', undefined],
  ['point', 'string', 'x'],
  ['point', 'without its list', { x: 1 }],
  ['point', 'array', [{ x: 1, s: [] }]],
  ['points', 'missing', undefined],
  ['points', 'one document', { x: 1, s: [] }],
  ['points', '[null]', [null]],
];
for (const [field, label, value] of cases) {
  await d.collection('T').deleteMany({});
  await d.collection('T').insertOne(value === undefined ? {} : { [field]: value });
  console.log(`${field} <- ${label}:`, await attempt(() => db.orm.T.select(field).all().toArray()));
}
const a = new ObjectId();
await d.collection('Author').deleteMany({});
await d.collection('Post').deleteMany({});
await d.collection('Author').insertOne({ _id: a, name: 'Ada' });
await d
  .collection('Post')
  .insertMany([
    { authorId: a, cover: { imageId: new ObjectId() }, comments: [{ byId: new ObjectId() }] },
    { authorId: new ObjectId() },
  ]);
console.log('embedded models and a missing author:');
console.log(await attempt(() => db.orm.Post.include('author').all().toArray()));
await db.close();
await c.close();
