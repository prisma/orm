const { spawnSync } = require('node:child_process');
const { stripVTControlCharacters } = require('node:util');
const { writeFileSync } = require('node:fs');

const ID = 'id String @id @default(auto()) @map("_id") @db.ObjectId';
const model = (...fields) => `model A {\n  ${fields.join('\n  ')}\n}`;
const withDefault = (type, value, rest = '') => model(ID, `v ${type} @default(${value}) ${rest}`);
const cases = {
  'uuid(1)': withDefault('String', 'uuid(1)'),
  'uuid("4")': withDefault('String', 'uuid("4")'),
  'uuid(4, 7)': withDefault('String', 'uuid(4, 7)'),
  'cuid(1)': withDefault('String', 'cuid(1)'),
  'cuid(3)': withDefault('String', 'cuid(3)'),
  'ulid(1)': withDefault('String', 'ulid(1)'),
  'nanoid(1)': withDefault('String', 'nanoid(1)'),
  'nanoid(2)': withDefault('String', 'nanoid(2)'),
  'nanoid(255)': withDefault('String', 'nanoid(255)'),
  'nanoid(256)': withDefault('String', 'nanoid(256)'),
  'ksuid()': withDefault('String', 'ksuid()'),
  'sequence()': withDefault('Int', 'sequence()'),
  'autoincrement()': withDefault('Int', 'autoincrement()'),
  'dbgenerated()': withDefault('String', 'dbgenerated()'),
  'uuid() on @db.ObjectId': withDefault('String', 'uuid()', '@db.ObjectId'),
  'uuid() on an @db.ObjectId id': model(
    'id String @id @default(uuid()) @map("_id") @db.ObjectId',
  ),
  'uuid() on @db.String': withDefault('String', 'uuid()', '@db.String'),
  'uuid() on Bytes': withDefault('Bytes', 'uuid()'),
  'uuid() on a list': withDefault('String[]', 'uuid()'),
  'uuid() on an enum': `${withDefault('E', 'uuid()')}\nenum E {\n  X\n}`,
  'uuid() in a composite type': `${model(ID, 'c C')}\ntype C {\n  v String @default(uuid())\n}`,
  'cuid() on an optional field': withDefault('String?', 'cuid()'),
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
  if (!/^error:|is valid/im.test(text)) {
    console.error(`No verdict for "${name}":\n${text}`);
    process.exit(1);
  }
  const said = text.split('\n').filter((line) => /^error:|^- Warning|is valid/.test(line));
  console.log(`--- ${name}\n${said.join('\n')}`);
}
