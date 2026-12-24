const { PrismaClient } = require('@prisma/client');
const { MongoClient, ObjectId } = require('mongodb');
const HEX = '64aa64aa64aa64aa64aa64aa';
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const d = c.db('r6');
  const attempt = (f) => f().then(JSON.stringify, (e) => `ERROR ${e.code} ${e.message.replace(/\s+/g, ' ').slice(-120)}`);
  const orderBy = { id: 'asc' };
  const show = async (title, one, list, many, key, parent) => {
    console.log(`== ${title}`);
    console.log('  read              ', await attempt(() => many.findMany({ orderBy })));
    console.log('  filter on the key ', await attempt(() => many.findMany({ where: { [key]: HEX }, orderBy })));
    console.log('  filter by parent  ', await attempt(() => many.findMany({ where: { [parent]: { id: HEX } }, orderBy })));
    console.log('  include the parent', await attempt(() => many.findMany({ include: { [parent]: true }, orderBy })));
    console.log('  include the list  ', await attempt(() => one.findMany({ include: { [list]: { orderBy } } })));
  };
  const posts = (title) => show(title, p.author, 'posts', p.post, 'authorId', 'author');
  const items = (title) => show(title, p.owner, 'items', p.item, 'ownerId', 'owner');

  await d.collection('Author').insertOne({ _id: new ObjectId(HEX) });
  await d.collection('Post').insertMany([{ _id: 1, authorId: new ObjectId(HEX) }, { _id: 2, authorId: HEX }]);
  await posts('text in a String @db.ObjectId (post 2)');
  await d.collection('Post').updateMany({ authorId: { $type: 'string' } }, [{ $set: { authorId: { $toObjectId: '$authorId' } } }]);
  await posts('after converting it to an ObjectId');

  await d.collection('Owner').insertOne({ _id: HEX });
  await d.collection('Item').insertMany([{ _id: 1, ownerId: HEX }, { _id: 2, ownerId: new ObjectId(HEX) }]);
  await items('an ObjectId in a String (item 2)');
  await d.collection('Item').updateMany({ ownerId: { $type: 'objectId' } }, [{ $set: { ownerId: { $toString: '$ownerId' } } }]);
  await items('after converting it to text');
  await p.$disconnect();
  await c.close();
})();
