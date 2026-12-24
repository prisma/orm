const { spawnSync } = require('node:child_process');
const { stripVTControlCharacters } = require('node:util');
const { writeFileSync } = require('node:fs');

const ID = 'id String @id @default(auto()) @map("_id") @db.ObjectId';
const models = (a, b) => `model A {\n  ${a.join('\n  ')}\n}\nmodel B {\n  ${b.join('\n  ')}\n}`;
const A_LIST = ['bIDs String[] @db.ObjectId', 'bs B[] @relation(fields: [bIDs], references: [id])'];
const B_LIST = ['aIDs String[] @db.ObjectId', 'as A[] @relation(fields: [aIDs], references: [id])'];
const cases = {
  'both sides have a list': models([ID, ...A_LIST], [ID, ...B_LIST]),
  'the other side is a bare list': models([ID, ...A_LIST], [ID, 'as A[]']),
  'the other side is a bare single field': models([ID, ...A_LIST], [ID, 'a A?']),
  'no other side': models([ID, ...A_LIST], [ID]),
  'both sides are bare': models([ID, 'bs B[]'], [ID, 'as A[]']),
  'text ids in the list, ObjectId id': models([ID, 'bIDs String[]', A_LIST[1]], [ID, ...B_LIST]),
  'Int ids in the list, text id': models([ID, 'bIDs Int[]', A_LIST[1]], [ID, ...B_LIST]),
  'Int ids in the list, Int @db.Int id': models(
    [ID, 'bIDs Int[]', A_LIST[1]],
    ['id Int @id @map("_id") @db.Int', ...B_LIST],
  ),
  'the list refers to a unique field that is not the id': models(
    [ID, 'bIDs String[]', 'bs B[] @relation(fields: [bIDs], references: [code])'],
    [ID, 'code String @unique', ...B_LIST],
  ),
  'two fields, one of them a list': models(
    [
      ID,
      'x String',
      'bIDs String[] @db.ObjectId',
      'bs B[] @relation(fields: [bIDs, x], references: [id, y])',
    ],
    [ID, 'y String', ...B_LIST],
  ),
  'fields names no list': models(
    [ID, 'bs B[] @relation(fields: [id], references: [aId])'],
    [ID, 'aId String @db.ObjectId', 'a A @relation(fields: [aId], references: [id])'],
  ),
  'a single relation over a list': models(
    [ID, 'bIDs String[] @db.ObjectId', 'b B @relation(fields: [bIDs], references: [id])'],
    [ID, 'as A[]'],
  ),
  'only fields': models([ID, A_LIST[0], 'bs B[] @relation(fields: [bIDs])'], [ID, ...B_LIST]),
  'onDelete on the list relation': models(
    [ID, A_LIST[0], 'bs B[] @relation(fields: [bIDs], references: [id], onDelete: Cascade)'],
    [ID, ...B_LIST],
  ),
  'a second relation to the model, no names': models(
    [
      ID,
      ...A_LIST,
      'mainId String @db.ObjectId',
      'main B @relation(fields: [mainId], references: [id])',
    ],
    [ID, ...B_LIST, 'mainOf A[]'],
  ),
  'a mapped list': models(
    [ID, 'bIDs String[] @map("b_ids") @db.ObjectId', A_LIST[1]],
    [ID, ...B_LIST],
  ),
  'an ignored list': models([ID, 'bIDs String[] @db.ObjectId @ignore', A_LIST[1]], [ID, ...B_LIST]),
  'an ignored relation': models([ID, A_LIST[0], `${A_LIST[1]} @ignore`], [ID, ...B_LIST]),
  'the other model ignored': models(
    [ID, A_LIST[0], `${A_LIST[1]} @ignore`],
    [ID, ...B_LIST, '@@ignore'],
  ),
  'a self-relation with one list and a bare list': `model A {\n  ${ID}\n  aIDs String[] @db.ObjectId\n  as A[] @relation("x", fields: [aIDs], references: [id])\n  bs A[] @relation("x")\n}`,
};
for (const [name, schema] of Object.entries(cases)) {
  writeFileSync(
    'case.prisma',
    `datasource db {\n  provider = "mongodb"\n  url = env("DATABASE_URL")\n}\n${schema}\n`,
  );
  const { stdout, stderr } = spawnSync(
    'pnpm',
    ['exec', 'prisma', 'validate', '--schema', 'case.prisma'],
    { encoding: 'utf8' },
  );
  const text = stripVTControlCharacters(`${stdout}${stderr}`);
  if (!/^error:|is valid/m.test(text)) {
    console.error(`No verdict for "${name}":\n${text}`);
    process.exit(1);
  }
  const said = text.split('\n').filter((line) => /^error:|^- Warning|is valid/.test(line));
  console.log(`--- ${name}\n${said.join('\n')}`);
}
