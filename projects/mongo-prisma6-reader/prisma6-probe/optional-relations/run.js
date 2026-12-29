const { PrismaClient } = require('@prisma/client');

const attempt = async (label, call) => {
  try {
    console.log(label, JSON.stringify(await call()));
  } catch (error) {
    console.log(label, 'FAILS', error.code ?? '', error.message.trim().split('\n').at(-1));
  }
};

(async () => {
  const p = new PrismaClient();
  for (const [label, owner, thing] of [
    ['an optional relation over a required key', 'looseOwner', 'looseThing'],
    ['a required relation over a required key', 'strictOwner', 'strictThing'],
    ['an optional relation over an optional key', 'nullOwner', 'nullThing'],
  ]) {
    console.log(`=== ${label}`);
    await p[owner].create({ data: { id: 1 } });
    await p[thing].create({ data: { id: 1, ownerId: 1 } });
    await attempt('  delete the owner', () => p[owner].delete({ where: { id: 1 } }));
    await attempt('  the thing after it', () => p[thing].findUnique({ where: { id: 1 } }));
    await p[thing].create({ data: { id: 2, ownerId: 9 } });
    await attempt('  include an owner that is missing', () =>
      p[thing].findUnique({ where: { id: 2 }, include: { owner: true } }),
    );
  }
  console.log('=== a one-to-one relation over an optional key, which is unique');
  for (const id of [1, 2]) {
    await p.oneOwner.create({ data: { id } });
    await p.oneThing.create({ data: { id, ownerId: id } });
  }
  for (const id of [1, 2]) {
    await attempt(`  delete owner ${id}`, () => p.oneOwner.delete({ where: { id } }));
  }
  await attempt('  the things after it', () => p.oneThing.findMany());
  await p.$disconnect();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
