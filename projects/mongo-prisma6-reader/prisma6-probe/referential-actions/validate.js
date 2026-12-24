const { execFile } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const run = require('node:util').promisify(execFile);
const ID = 'id String @id @default(auto()) @map("_id") @db.ObjectId';
const pair = (req, args, ref = 'id') =>
  `model U {\n  ${ID}\n  email String @unique\n  ps P[]\n}\nmodel P {\n  ${ID}\n  uId String${req ? '' : '?'} ${ref === 'id' ? '@db.ObjectId' : ''}\n  u U${req ? '' : '?'} @relation(fields: [uId], references: [${ref}]${args})\n}`;
const self = (args, unique = false) =>
  `model U {\n  ${ID}\n  bId String? ${unique ? '@unique ' : ''}@db.ObjectId\n  b U? @relation("x", fields: [bId], references: [id]${args})\n  bs U${unique ? '?' : '[]'} @relation("x")\n}`;
const cases = {};
for (const a of ['Cascade', 'Restrict', 'NoAction', 'SetNull', 'SetDefault', 'Nope'])
  for (const k of ['onDelete', 'onUpdate'])
    for (const req of [true, false])
      cases[`${req ? 'required' : 'optional'} ${k}: ${a}`] = pair(req, `, ${k}: ${a}`);
cases['onDelete as a string'] = pair(true, ', onDelete: "Cascade"');
cases['onDelete twice'] = pair(true, ', onDelete: Cascade, onDelete: Restrict');
cases['map'] = pair(true, ', map: "x"');
cases['onDelete on the back-relation'] = pair(true, '').replace(
  'ps P[]',
  'ps P[] @relation(onDelete: Cascade)',
);
for (const [n, a] of [
  ['nothing', ''],
  ['onDelete NoAction', ', onDelete: NoAction'],
  ['onUpdate NoAction', ', onUpdate: NoAction'],
  ['both NoAction', ', onDelete: NoAction, onUpdate: NoAction'],
  ['Restrict and NoAction', ', onDelete: Restrict, onUpdate: NoAction'],
  ['both Restrict', ', onDelete: Restrict, onUpdate: Restrict'],
  ['Cascade', ', onDelete: Cascade, onUpdate: Cascade'],
  ['SetNull', ', onDelete: SetNull, onUpdate: NoAction'],
]) {
  cases[`self-relation one-to-many, ${n}`] = self(a);
  cases[`self-relation one-to-one, ${n}`] = self(a, true);
}
cases['composite key, one optional, nothing'] =
  `model U {\n  ${ID}\n  a String\n  b String\n  ps P[]\n  @@unique([a, b])\n}\nmodel P {\n  ${ID}\n  a String\n  b String?\n  u U? @relation(fields: [a, b], references: [a, b])\n}`;
cases['composite key, one optional, SetNull'] = cases[
  'composite key, one optional, nothing'
].replace('references: [a, b]', 'references: [a, b], onDelete: SetNull');
cases['cycle of two models, defaults'] =
  `model A {\n  ${ID}\n  bId String @db.ObjectId\n  b B @relation("ab", fields: [bId], references: [id])\n  bs B[] @relation("ba")\n}\nmodel B {\n  ${ID}\n  aId String @db.ObjectId\n  a A @relation("ba", fields: [aId], references: [id])\n  as A[] @relation("ab")\n}`;
(async () => {
  const es = Object.entries(cases);
  const out = [];
  let next = 0;
  const w = async () => {
    while (next < es.length) {
      const i = next++;
      writeFileSync(
        `c${i}.prisma`,
        `datasource db {\n  provider = "mongodb"\n  url = env("DATABASE_URL")\n}\n${es[i][1]}\n`,
      );
      try {
        const r = await run('node_modules/.bin/prisma', ['validate', '--schema', `c${i}.prisma`], {
          env: { ...process.env, NO_COLOR: '1' },
        });
        out[i] = ['valid', ...`${r.stdout}${r.stderr}`.split('\n').filter((l) => /warn/i.test(l))];
      } catch (e) {
        out[i] = `${e.stdout}${e.stderr}`
          .split('\n')
          .filter((l) => /^error: /i.test(l) && !/schema validation/.test(l));
      }
    }
  };
  await Promise.all([w(), w(), w()]);
  for (const [i, [n]] of es.entries()) console.log(`${n}\n  ${out[i].join('\n  ')}`);
})();
