const { PrismaClient } = require('@prisma/client');
(async () => {
  const p = new PrismaClient();
  if (process.argv[2] === 'create') {
    await p.t.create({
      data: {
        s: 'a',
        i: 1,
        i32: 1,
        f: 1,
        b: true,
        big: 1n,
        dt: new Date(0),
        oid: '64aa64aa64aa64aa64aa64aa',
        bytes: Buffer.from('a'),
        role: 'USER',
        json: {},
        point: { x: 1 },
        points: [{ x: 1 }],
      },
    });
    // Prisma 6 stores no null for a list, so another program does.
    await p.$runCommandRaw({
      update: 'T',
      updates: [{ q: {}, u: { $push: { points: { x: 2, s: null } } } }],
    });
  }
  if (process.argv[2] === 'null') {
    await p.$runCommandRaw({
      update: 'T',
      updates: [{ q: {}, u: { $set: { 'point.s': null } } }],
    });
  }
  const select = { id: true, tags: true, point: true, points: true };
  console.log('Prisma 6 reads', JSON.stringify(await p.t.findMany({ select })));
  await p.$disconnect();
})();
