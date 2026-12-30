const { PrismaClient } = require('@prisma/client');
const { MongoClient } = require('mongodb');

const attempt = async (label, call) => {
  try {
    console.log(label, JSON.stringify(await call()));
  } catch (error) {
    console.log(label, 'FAILS', error.code ?? '', error.message.trim().split('\n').at(-1));
  }
};

const pairs = [
  ['one-to-many, @ignore on the side that holds the key', 'keyManyOwner', 'things', 'keyManyThing'],
  ['one-to-many, @ignore on the list', 'listManyOwner', 'things', 'listManyThing'],
  ['one-to-one, @ignore on the side that holds the key', 'keyOneOwner', 'thing', 'keyOneThing'],
  ['one-to-one, @ignore on the side without the key', 'backOneOwner', 'thing', 'backOneThing'],
  [
    'one-to-many with a required key, @ignore on the key side',
    'requiredOwner',
    'things',
    'requiredThing',
  ],
];

(async () => {
  const mongo = await new MongoClient(process.env.DATABASE_URL).connect();
  const p = new PrismaClient();
  await p.$connect();
  for (const [label, owner, back, thing] of pairs) {
    console.log(`=== ${label}`);
    await p[owner].create({ data: { id: 1 } });
    await attempt('  write the key', () => p[thing].create({ data: { id: 1, ownerId: 1 } }));
    await attempt('  include the key side', () => p[thing].findMany({ include: { owner: true } }));
    await attempt('  include the other side', () =>
      p[owner].findMany({ include: { [back]: true } }),
    );
    await attempt('  filter by the other side', () =>
      p[owner].findMany({ where: { [back]: back === 'things' ? { some: { id: 1 } } : { id: 1 } } }),
    );
    await attempt('  delete the owner', () => p[owner].delete({ where: { id: 1 } }));
  }
  console.log('=== two relations, one with an ignored side');
  await p.person.create({ data: { id: 1 } });
  await attempt('  write the keys', () =>
    p.letter.create({ data: { id: 1, authorId: 1, readerId: 1 } }),
  );
  for (const side of ['author', 'reader']) {
    await attempt(`  include ${side}`, () => p.letter.findMany({ include: { [side]: true } }));
  }
  for (const side of ['written', 'received']) {
    await attempt(`  include ${side}`, () => p.person.findMany({ include: { [side]: true } }));
  }
  await p.$disconnect();
  await mongo.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
