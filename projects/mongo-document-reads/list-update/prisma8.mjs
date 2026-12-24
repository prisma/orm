// Run from test/integration, after a build: node <this file> <mongodb url> read|update
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const { resolve } = createRequire(`${process.cwd()}/package.json`);
const load = (name) => import(pathToFileURL(resolve(name)).href);
const { default: mongo } = await load('@internal/mongo/runtime');
const { contractFromJson } = await load('@internal/mongo/static');
const { MongoClient } = await load('mongodb');
const [url, step] = process.argv.slice(2);
const client = await new MongoClient(url).connect();
const stored = client.db().collection('T');
if (step === 'update') {
  const missing = { tags: { $eq: null, $not: { $type: 'array' } } };
  const { modifiedCount } = await stored.updateMany(missing, { $set: { tags: [] } });
  console.log('the update of the upgrade instructions changed', modifiedCount);
}
const json = readFileSync('test/mongo/document-reads/_fixture/generated/contract.json', 'utf8');
const db = mongo({
  contract: contractFromJson(JSON.parse(json)),
  mongoClient: client,
  dbName: 'r6',
});
const rows = db.orm.T.select('id', 'tags', 'point', 'points');
const document = await stored.findOne();
console.log('stored keys   ', Object.keys(document).join(' '));
console.log('stored points ', JSON.stringify(document.points));
console.log('Prisma 8 reads', JSON.stringify(await rows.all()));
console.log('Prisma 8 where({ tags: [] }) finds', (await rows.where({ tags: [] }).all()).length);
await client.close();
