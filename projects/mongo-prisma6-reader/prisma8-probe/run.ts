import mongo from '@prisma/orm-mongo/runtime';
import { MongoClient, ObjectId } from 'mongodb';
import contract from './contract';

const url = 'mongodb://127.0.0.1:27977/lists?directConnection=true';
const c = new MongoClient(url);
const d = c.db('lists');
await d.dropDatabase();
const [a, b, x] = [new ObjectId(), new ObjectId(), new ObjectId()];
await d.collection('Tag').insertMany([
  { _id: a, name: 'a' },
  { _id: b, name: 'b' },
]);
await d
  .collection('Post')
  .insertMany([
    { title: 'two', tagIDs: [a, b] },
    { title: 'dangling', tagIDs: [x, b] },
    { title: 'empty', tagIDs: [] },
    { title: 'nokey' },
  ]);
const db = mongo({ contract, url });
const posts = await db.orm.Post.include('tags').all();
const names: string[][] = posts.map((p) => p.tags.map((t) => t.name));
console.log(JSON.stringify(posts.map((p, i) => [p.title, p.tagIDs?.length, names[i]])));
console.log(
  JSON.stringify(
    (await db.orm.Tag.include('posts').all()).map((t) => [t.name, t.posts.map((p) => p.title)]),
  ),
);
await db.close?.();
await c.close();
