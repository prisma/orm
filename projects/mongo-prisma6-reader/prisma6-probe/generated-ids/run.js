const { writeFileSync } = require('node:fs');
const { PrismaClient } = require('@prisma/client');
const { MongoClient } = require('mongodb');
const { EJSON } = require('bson');

const MODELS = ['Uuid', 'Uuid4', 'Uuid7', 'Cuid', 'Cuid1', 'Cuid2', 'Ulid', 'Nanoid'];

(async () => {
  const mongo = await new MongoClient(process.env.DATABASE_URL).connect();
  const db = mongo.db('r6');
  const p = new PrismaClient();
  const attempt = async (name, run) => {
    try {
      console.log(name, JSON.stringify(await run()));
    } catch (error) {
      console.log(name, 'FAILS', error.code ?? '', error.message.trim().split('\n').at(-1));
    }
  };

  for (const model of MODELS) {
    const delegate = p[model[0].toLowerCase() + model.slice(1)];
    await delegate.create({ data: {} });
    await delegate.createMany({ data: [{}, {}] });
  }
  const parent = await p.uuid.create({ data: { label: 'parent', events: { create: [{}, {}] } } });
  await attempt('upsert by id', () =>
    p.uuid.upsert({ where: { id: 'given' }, create: { label: 'new' }, update: {} }),
  );
  await attempt('an id and an optional field set to null', () =>
    p.cuid.create({ data: { id: 'own', code: null } }),
  );
  await attempt('uuid() on an @db.ObjectId field', () => p.objectIdField.create({ data: {} }));
  await attempt('cuid() on an @db.ObjectId id', () => p.objectIdId.create({ data: {} }));

  const documents = {};
  for (const name of [...MODELS, 'Event']) {
    documents[name] = await db.collection(name).find().toArray();
    console.log(name, EJSON.stringify(documents[name]));
  }
  console.log('children of the parent', await p.event.count({ where: { uuidId: parent.id } }));
  writeFileSync('/out/documents.json', `${EJSON.stringify(documents, null, 2)}\n`);

  await p.$disconnect();
  await mongo.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
